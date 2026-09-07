// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Capped} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Capped.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";

/// @title CriptoClaseToken (CCL)
/// @notice Classroom currency with an on-chain reward shop. A teacher opens a class with a
///         fixed allocation of CCL, pays students for participating, and gets those same
///         coins back when they are spent in the shop. It carries no economic value and is
///         not intended for trading on any market.
/// @dev Ownership is two-step (`Ownable2Step`): handing the contract over to another
///      teacher requires the new one to accept, so a mistyped address cannot orphan it.
///
///      A single deployment hosts many classes. A class is the unit that matters to a
///      teacher — its own roster, its own catalog, its own money supply — while the token
///      itself stays one ERC20.
///
///      THE ECONOMY. CCL is minted exactly twice: when a class opens, and when its teacher
///      deliberately calls `fundClass`. Nothing else creates it and nothing destroys it.
///      Rewarding a participation is a transfer out of the teacher's balance; redeeming a
///      prize is a transfer back into it. The coins go round.
///
///      That makes a balance MONEY rather than a receipt. Classmates may pay each other, so
///      holding CCL no longer proves the holder earned it — a deliberate trade, made because
///      a currency the students cannot spend on each other is not a currency at all.
///
///      THE CLASS BOUNDARY BINDS STUDENTS, NOT TEACHERS. A student holds exactly one seat
///      and can only ever pay a classmate or their own teacher, so money a class issued can
///      never reach another class through a student. A teacher is trusted and is not fenced
///      in: they may mint at will with `fundClass`, and one address teaching several classes
///      holds ONE pooled balance, because an ERC20 keys balances by address and not by class.
///      So `issued` is an honest record of what a class minted, not a promise about what is
///      circulating in it. Fencing teachers in would close only half of that gap while
///      advertising a guarantee this design cannot keep, which is worse than not claiming it.
contract CriptoClaseToken is ERC20Capped, Ownable2Step {
    /// @notice A course the teacher runs. Position in the array is the id.
    /// @dev `issued` is the total ever minted into this class: the allocation made when it
    ///      was opened plus every later top-up. It only grows, and it is a record rather
    ///      than a limit -- nothing is ever checked against it.
    ///
    ///      What actually bounds a class is the teacher's own balance. CCL is no longer
    ///      minted per participation: the coins circulate. The teacher pays students out of
    ///      the class allocation, students pay the teacher back when they redeem, and the
    ///      same coins go around again. Scarcity is what makes a price mean something.
    struct Class {
        string name;
        uint256 issued;
        bool open;
    }

    /// @notice An item the teacher offers in exchange for participations.
    /// @dev `classId` is stored on the reward itself so a redemption can be traced back to
    ///      a class without the caller having to say which one it meant.
    struct Reward {
        uint256 classId;
        string name;
        uint256 cost;
        uint256 stock;
        bool active;
    }

    /// @notice Lifecycle of a redemption. The prize is handed over in the classroom,
    ///         so the on-chain record stays open until the teacher confirms delivery.
    enum RedemptionStatus {
        Pending,
        Fulfilled
    }

    /// @notice A student's claim on a reward, paid for and awaiting delivery.
    /// @dev `cost` is a snapshot taken at redemption time so the record stays truthful
    ///      even if the catalog changes afterwards.
    struct Redemption {
        uint256 classId;
        address student;
        uint256 rewardId;
        uint256 cost;
        RedemptionStatus status;
    }

    /// @notice A seat on a class roster.
    /// @dev `active` rather than deletion: past redemptions and rewards point at this
    ///      account, and a roster that forgets whom it paid explains nothing afterwards.
    ///      A seat is deactivated when the teacher releases the name (see `releaseSeat`).
    struct Student {
        address account;
        string name;
        bool active;
    }

    /// @notice A student's encrypted private key, published so they can sign in anywhere.
    ///
    /// @dev This is the heart of the access model, and it is worth being precise about
    ///      what it does and does not protect.
    ///
    ///      The key is generated at random in the student's browser and encrypted there
    ///      under their password; only the ciphertext ever reaches this contract. The
    ///      alternative — deriving the key from the password directly — was rejected
    ///      because stretching a password raises the cost of each guess but never adds
    ///      entropy: a key derived from a weak password is a weak key, whatever the
    ///      iteration count. A random key is strong on its own, and the password merely
    ///      guards the box it sits in. That separation is also what lets a student change
    ///      their password without changing their address, by re-encrypting the same key.
    ///
    ///      `blob` is opaque on purpose. Its format is the front end's business, and
    ///      keeping the contract ignorant of it means the encryption can be revised
    ///      without a migration. It carries its own version marker.
    ///
    ///      What this does NOT provide: secrecy or rate limiting. Everything here is
    ///      public and permanent, so an attacker can copy the ciphertext and grind
    ///      passwords offline for as long as they like, with nothing to lock them out.
    ///      A weak password is broken eventually no matter what this contract does.
    struct Keystore {
        bool exists;
        /// @dev Position of the seat on `_students[classId]`, so releasing a name can find
        ///      the roster entry it belongs to without scanning.
        uint256 seat;
        address account;
        bytes blob;
    }

    /// @notice A teacher's encrypted private key, published so they can sign in anywhere.
    ///
    /// @dev The teacher used to reach their key by deriving it from a ten-word passphrase,
    ///      because the single global owner could mint without limit and a weak secret
    ///      would have handed an attacker the whole system. That is no longer true: a
    ///      teacher now owns only their own classes, and the damage a stolen teacher key
    ///      can do is bounded by those classes' caps. A password the teacher can actually
    ///      change is worth more than a passphrase they can only lose — so a teacher now
    ///      holds a keystore exactly like a student's.
    ///
    ///      Unlike a student's, this is not scoped to a class: a teacher is the same person
    ///      across every class they run, so their name is unique across the whole contract.
    struct TeacherKeystore {
        bool exists;
        address account;
        bytes blob;
    }

    /// @dev Position in the array is the id. Nothing is ever removed, so ids are stable.
    Class[] private _classes;
    Reward[] private _rewards;
    Redemption[] private _redemptions;

    /// @dev Per-class rosters. Solidity cannot return a nested dynamic array from storage
    ///      in one read, so each class keeps its own list rather than one global array
    ///      that the caller would have to filter.
    mapping(uint256 classId => Student[]) private _students;

    /// @dev Ids into `_rewards` and `_redemptions`, grouped by class. The records
    ///      themselves stay in flat arrays so their ids remain globally unique.
    mapping(uint256 classId => uint256[]) private _classRewards;
    mapping(uint256 classId => uint256[]) private _classRedemptions;

    /// @dev Keyed by a hash of the student's *normalized* name, computed off chain.
    ///      Normalization — lowercase, accents stripped, spacing collapsed — cannot be
    ///      done in Solidity at any sane cost, so the front end does it and passes the
    ///      digest. Nothing is trusted to it: the hash is an index for finding a keystore,
    ///      never a credential. Holding the password is what proves who you are.
    mapping(uint256 classId => mapping(bytes32 nameHash => Keystore)) private _keystores;

    /// @dev Answers "is this address enrolled here" without walking the roster.
    mapping(uint256 classId => mapping(address account => bool)) private _enrolled;

    /// @dev The one class an address holds a seat in, stored as `classId + 1` so that 0
    ///      keeps meaning "not a student anywhere". An address may hold exactly one seat on
    ///      the whole contract. That is what lets the transfer policy answer "are these two
    ///      classmates?" in a single read -- and, more to the point, what stops a student
    ///      sitting in two classes from bridging tokens between them.
    mapping(address account => uint256 classIdPlusOne) private _classOfStudent;

    /// @dev The teacher who created each class and is the only one who may administer it.
    ///      Set once in `createClass` and never changed: a class belongs to whoever opened it.
    mapping(uint256 classId => address teacher) private _teacherOf;

    /// @dev The classes each teacher runs, so the teacher panel can show only their own
    ///      without scanning every class on the contract.
    mapping(address teacher => uint256[] classIds) private _classesOf;

    /// @dev A teacher's encrypted key, keyed by the hash of their normalized name. Global,
    ///      not per-class: the same teacher signs in the same way whatever class they open.
    mapping(bytes32 nameHash => TeacherKeystore) private _teacherKeystores;

    /// @dev Whether an address has ever opened a class. Used by the transfer policy to tell
    ///      a teacher from a student now that there is no single global owner to compare against.
    mapping(address account => bool) private _isTeacher;

    /// @dev Invite codes the admin has enabled, keyed by `keccak256(bytes(code))`. Reusable:
    ///      enabling a code lets any number of teachers open a class with it. The preimage is
    ///      the shared secret the admin publishes; only its hash is ever stored on chain.
    mapping(bytes32 codeHash => bool enabled) private _classCodeEnabled;

    /// @dev Resolves a class name to its id, so a link can carry the name instead of a raw
    ///      number and still land on exactly one class. Stored as `classId + 1`, leaving 0 to
    ///      mean "no such name" — which is what makes the name globally unique: a second class
    ///      claiming a name already here is rejected. The front end hashes the *slug* of the
    ///      name (the same form the URL carries), so two names that would share a link collide.
    mapping(bytes32 classNameHash => uint256 classIdPlusOne) private _classByName;

    /// @notice Rewarding zero tokens would only produce a meaningless entry in the history.
    error RewardAmountMustBePositive();

    /// @notice A transfer the policy forbids: neither side is a teacher and the two
    ///         accounts do not share a class. Classmates may trade; strangers may not.
    error PeerTransferNotAllowed(address from, address to);

    error ClassNameRequired();
    error ClassSupplyMustBePositive();
    /// @notice A class name (by its hash) is already taken, so it cannot be reused.
    error ClassNameAlreadyTaken(bytes32 classNameHash);
    error ClassNotFound(uint256 classId);
    error ClassClosed(uint256 classId);
    /// @notice Issuing zero extra CCL would be a no-op with a misleading event.
    error FundAmountMustBePositive();

    error RewardNameRequired();
    error RewardCostMustBePositive();
    error RewardStockMustBePositive();
    error RewardNotFound(uint256 rewardId);
    error RewardNotAvailable(uint256 rewardId);
    error RewardOutOfStock(uint256 rewardId);

    error RedemptionNotFound(uint256 redemptionId);
    error RedemptionAlreadyFulfilled(uint256 redemptionId);

    error StudentNameRequired();
    error StudentKeystoreRequired();

    /// @notice The code offered to open a class is not one the admin has enabled.
    error InvalidClassCode();
    /// @notice Only the teacher who opened a class may administer it.
    error NotClassTeacher(uint256 classId, address caller);
    error TeacherNameRequired();
    error TeacherKeystoreRequired();
    /// @notice A teacher tried to register a name another address already holds.
    error TeacherNameAlreadyTaken(bytes32 nameHash);
    /// @notice No teacher keystore exists for this name.
    error TeacherNotFound(bytes32 nameHash);
    /// @notice Only the account a teacher keystore unlocks may re-encrypt it.
    error NotTeacherKeystoreOwner(bytes32 nameHash, address caller);

    error NameAlreadyTaken(uint256 classId, bytes32 nameHash);
    error SeatNotFound(uint256 classId, bytes32 nameHash);
    error AccountAlreadyEnrolled(uint256 classId, address account);
    error NotSeatOwner(uint256 classId, bytes32 nameHash, address caller);
    error NotEnrolled(uint256 classId, address account);
    /// @notice One address, one seat. Enrolling again from an account that already sits in
    ///         a class would open a route for tokens to leak from one class into another.
    error AccountInAnotherClass(address account, uint256 classId);

    /// @notice Emitted when a teacher opens a class. `teacher` is the account that created
    ///         it and the only one who may administer it thereafter.
    event ClassCreated(
        uint256 indexed classId,
        address indexed teacher,
        string name,
        uint256 initialSupply
    );
    event ClassOpenChanged(uint256 indexed classId, bool open);

    /// @notice Emitted when a teacher issues more CCL into a class they already run.
    /// @dev Deliberately its own event rather than a silent side effect of rewarding.
    ///      Creating money is the one act in this economy that is not a transfer, so it is
    ///      the one act that should be impossible to miss in the log.
    event ClassFunded(
        uint256 indexed classId,
        address indexed teacher,
        uint256 amount,
        uint256 issued
    );

    /// @notice Emitted when the admin enables or disables an invite code (by its hash).
    event ClassCodeChanged(bytes32 indexed codeHash, bool enabled);

    /// @notice Emitted the first time an address opens a class and publishes its teacher key.
    event TeacherRegistered(address indexed teacher, bytes32 indexed nameHash);

    /// @notice Emitted when a teacher re-encrypts their key under a new password.
    event TeacherKeystoreUpdated(bytes32 indexed nameHash);

    /// @notice Emitted when the teacher rewards a student for participating in class.
    /// @dev ERC20 already emits Transfer on mint, but that log cannot express intent.
    ///      This is the event the class history is actually built from.
    event ParticipationRewarded(
        uint256 indexed classId,
        address indexed student,
        uint256 amount
    );

    event RewardCreated(
        uint256 indexed rewardId,
        uint256 indexed classId,
        string name,
        uint256 cost,
        uint256 stock
    );
    event RewardActiveChanged(uint256 indexed rewardId, bool active);
    event RewardRedeemed(
        uint256 indexed redemptionId,
        address indexed student,
        uint256 indexed rewardId,
        uint256 cost
    );
    event RedemptionFulfilled(
        uint256 indexed redemptionId,
        address indexed student
    );

    /// @notice Emitted when a student takes a seat on a class roster.
    event StudentEnrolled(
        uint256 indexed classId,
        address indexed account,
        bytes32 indexed nameHash,
        string name
    );

    /// @notice Emitted when a student re-encrypts their key under a new password.
    /// @dev The account does not change, which is the entire point of publishing an
    ///      encrypted key rather than deriving one from the password.
    event KeystoreUpdated(uint256 indexed classId, bytes32 indexed nameHash);

    /// @notice Emitted when the teacher frees a name so it can be claimed again.
    event SeatReleased(
        uint256 indexed classId,
        bytes32 indexed nameHash,
        address previousAccount
    );

    /// @param admin Address that administers the deployment: it enables the invite codes
    ///        teachers use to open classes, but it is not itself a teacher and never mints.
    /// @param maxSupply Ceiling across every class. Immutable once deployed; the
    ///        per-class caps set in `createClass` sit underneath it. Now that anyone with a
    ///        code can open a class, this is the real limit on how many CCL can ever exist.
    constructor(
        address admin,
        uint256 maxSupply
    ) ERC20("CriptoClase", "CCL") ERC20Capped(maxSupply) Ownable(admin) {}

    /// @notice CCL is indivisible: half a class participation does not exist.
    /// @dev Overriding ERC20's default of 18 makes the invalid state unrepresentable.
    function decimals() public pure override returns (uint8) {
        return 0;
    }

    /// @dev Restricts a class operation to the teacher who opened that class. Replaces the
    ///      old `onlyOwner`, which assumed one global teacher for every class.
    modifier onlyClassTeacher(uint256 classId) {
        _requireClass(classId);
        if (_teacherOf[classId] != msg.sender) {
            revert NotClassTeacher(classId, msg.sender);
        }
        _;
    }

    // ---------------------------------------------------------------------------------
    // Invite codes (admin)
    // ---------------------------------------------------------------------------------

    /// @notice Enables or disables an invite code a teacher may use to open a class.
    /// @dev Only the hash is passed, so the admin never puts the shared secret itself on
    ///      chain. The code is reusable by design: one code word, printed on the staffroom
    ///      wall, lets every teacher open their own class. It is a filter against a passing
    ///      student, not a cryptographic gate — anyone who learns the word can open classes,
    ///      which is why the global supply cap, not the code, is what bounds the damage.
    /// @param codeHash `keccak256(bytes(code))`, computed off chain.
    /// @param enabled Whether the code may open classes.
    function setClassCode(bytes32 codeHash, bool enabled) external onlyOwner {
        _classCodeEnabled[codeHash] = enabled;

        emit ClassCodeChanged(codeHash, enabled);
    }

    /// @notice Whether a code hash is currently enabled.
    function isClassCodeEnabled(bytes32 codeHash) external view returns (bool) {
        return _classCodeEnabled[codeHash];
    }

    // ---------------------------------------------------------------------------------
    // Classes
    // ---------------------------------------------------------------------------------

    /// @notice Opens a new class and makes the caller its teacher.
    ///
    /// @dev No longer restricted to a single owner: anyone holding an enabled invite code
    ///      may open a class, and whoever does becomes its teacher — the only account that
    ///      can reward, run the shop, or release seats there. `msg.sender` is the teacher's
    ///      own key, generated in their browser, so the class is bound to an account nobody
    ///      else can produce.
    ///
    ///      The first class an address opens also registers its teacher keystore, so the
    ///      teacher can sign in again from any device with only their name and password.
    ///      Opening a second class reuses that keystore: pass the same `teacherNameHash`
    ///      and an empty `teacherBlob`, and the already-stored key is left untouched.
    ///
    ///      Opening a class also mints its money supply, once, into the teacher's balance.
    ///      This is the only place CCL is created other than `fundClass`.
    ///
    /// @param name Label shown to the teacher, e.g. "3ro B - Matematica".
    /// @param initialSupply CCL minted to the teacher to run the class with.
    /// @param code The invite code, in the clear. Checked against the enabled hashes.
    /// @param classNameHash Hash of the name's slug, computed off chain. Its uniqueness is
    ///        enforced here so a link can carry the name and resolve to one class.
    /// @param teacherNameHash Hash of the teacher's normalized name, computed off chain.
    /// @param teacherName Display name, as the teacher typed it. Ignored if already registered.
    /// @param teacherBlob The teacher's encrypted key. Required on first registration, ignored after.
    /// @return classId Id assigned to the new class.
    function createClass(
        string calldata name,
        uint256 initialSupply,
        string calldata code,
        bytes32 classNameHash,
        bytes32 teacherNameHash,
        string calldata teacherName,
        bytes calldata teacherBlob
    ) external returns (uint256 classId) {
        if (!_classCodeEnabled[keccak256(bytes(code))]) {
            revert InvalidClassCode();
        }
        if (bytes(name).length == 0) {
            revert ClassNameRequired();
        }
        if (initialSupply == 0) {
            revert ClassSupplyMustBePositive();
        }
        if (_classByName[classNameHash] != 0) {
            revert ClassNameAlreadyTaken(classNameHash);
        }

        _registerTeacher(teacherNameHash, teacherName, teacherBlob);

        classId = _classes.length;

        _classes.push(Class({name: name, issued: initialSupply, open: true}));
        _teacherOf[classId] = msg.sender;
        _classesOf[msg.sender].push(classId);
        // classId + 1, so 0 keeps meaning "unused" for names that were never taken.
        _classByName[classNameHash] = classId + 1;

        // The class's whole money supply, handed to the teacher to distribute. Bounded by
        // the global ERC20Capped ceiling, which reverts with ERC20ExceededCap.
        _mint(msg.sender, initialSupply);

        emit ClassCreated(classId, msg.sender, name, initialSupply);
    }

    /// @notice Issues more CCL into a class the caller teaches.
    ///
    /// @dev The pressure valve on a fixed supply. Without it a class whose students hoard
    ///      their CCL would simply stall: the teacher would have nothing left to reward
    ///      with and no way to get any.
    ///
    ///      It is a separate, explicit call on purpose. Rewarding a student moves money
    ///      that already exists; this creates money that did not. Keeping the two apart is
    ///      the whole lesson -- a central bank does not print a note every time somebody
    ///      buys bread. It prints when it decides to, and the decision is on the record.
    ///
    /// @param classId Class being funded. Only its own teacher may call this.
    /// @param amount Extra CCL to mint into the teacher's balance.
    function fundClass(
        uint256 classId,
        uint256 amount
    ) external onlyClassTeacher(classId) {
        if (amount == 0) {
            revert FundAmountMustBePositive();
        }

        Class storage class_ = _classes[classId];
        class_.issued += amount;

        _mint(msg.sender, amount);

        emit ClassFunded(classId, msg.sender, amount, class_.issued);
    }

    /// @notice Closes a class to new enrolments, or reopens it.
    /// @dev Closing does not freeze the class: students already on the roster keep
    ///      earning and redeeming. It only stops new seats being taken, which is what a
    ///      teacher wants once the term has started.
    function setClassOpen(
        uint256 classId,
        bool open
    ) external onlyClassTeacher(classId) {
        _classes[classId].open = open;

        emit ClassOpenChanged(classId, open);
    }

    /// @dev Ensures the caller has a teacher keystore under `nameHash`, registering it on
    ///      first use. A name already held by a *different* address is rejected; the same
    ///      address reopening under its own name is a no-op, so a teacher's second class
    ///      need not resend the blob.
    function _registerTeacher(
        bytes32 nameHash,
        string calldata name,
        bytes calldata blob
    ) private {
        TeacherKeystore storage keystore = _teacherKeystores[nameHash];

        if (keystore.exists) {
            if (keystore.account != msg.sender) {
                revert TeacherNameAlreadyTaken(nameHash);
            }
            return;
        }

        if (bytes(name).length == 0) {
            revert TeacherNameRequired();
        }
        if (blob.length == 0) {
            revert TeacherKeystoreRequired();
        }

        _teacherKeystores[nameHash] = TeacherKeystore({
            exists: true,
            account: msg.sender,
            blob: blob
        });
        _isTeacher[msg.sender] = true;

        emit TeacherRegistered(msg.sender, nameHash);
    }

    /// @notice Republishes the caller's teacher key under a new password.
    /// @dev The mirror of `updateKeystore` for teachers: reaching the account requires the
    ///      current password, so the old password authorises the change without the
    ///      contract ever seeing either one. The front end re-encrypts the same key, so the
    ///      teacher's address — and every class bound to it — stays put.
    function updateTeacherKeystore(
        bytes32 nameHash,
        bytes calldata blob
    ) external {
        TeacherKeystore storage keystore = _teacherKeystores[nameHash];

        if (!keystore.exists) {
            revert TeacherNotFound(nameHash);
        }
        if (keystore.account != msg.sender) {
            revert NotTeacherKeystoreOwner(nameHash, msg.sender);
        }
        if (blob.length == 0) {
            revert TeacherKeystoreRequired();
        }

        keystore.blob = blob;

        emit TeacherKeystoreUpdated(nameHash);
    }

    // ---------------------------------------------------------------------------------
    // Enrolment
    // ---------------------------------------------------------------------------------

    /// @notice Takes a seat on a class roster and publishes the caller's encrypted key.
    ///
    /// @dev Deliberately open to anyone who can reach the contract. Enrolling grants
    ///      nothing — no tokens, no privileges — so there is nothing to gain by taking a
    ///      seat under someone else's name, beyond being a nuisance. `releaseSeat` is the
    ///      answer to that nuisance, and it is the teacher's to call.
    ///
    ///      The caller signs with the very key `blob` encrypts, which is what binds the
    ///      seat to an account nobody else can produce.
    ///
    /// @param classId Class being joined.
    /// @param nameHash Hash of the student's normalized name, computed by the front end.
    /// @param name Display name, as the student typed it.
    /// @param blob The caller's private key, encrypted under their password.
    function enroll(
        uint256 classId,
        bytes32 nameHash,
        string calldata name,
        bytes calldata blob
    ) external {
        _requireClass(classId);

        if (!_classes[classId].open) {
            revert ClassClosed(classId);
        }
        if (bytes(name).length == 0) {
            revert StudentNameRequired();
        }
        if (blob.length == 0) {
            revert StudentKeystoreRequired();
        }
        if (_keystores[classId][nameHash].exists) {
            revert NameAlreadyTaken(classId, nameHash);
        }
        if (_enrolled[classId][msg.sender]) {
            revert AccountAlreadyEnrolled(classId, msg.sender);
        }
        // One address, one seat, contract wide. An account sitting in two classes could
        // take CCL from a classmate in one and hand it to a classmate in the other, and
        // the per-class supply would stop meaning anything.
        uint256 existing = _classOfStudent[msg.sender];
        if (existing != 0) {
            revert AccountInAnotherClass(msg.sender, existing - 1);
        }

        uint256 seat = _students[classId].length;

        _students[classId].push(
            Student({account: msg.sender, name: name, active: true})
        );

        _keystores[classId][nameHash] = Keystore({
            exists: true,
            seat: seat,
            account: msg.sender,
            blob: blob
        });

        _enrolled[classId][msg.sender] = true;
        // classId + 1, so 0 keeps meaning "holds no seat".
        _classOfStudent[msg.sender] = classId + 1;

        emit StudentEnrolled(classId, msg.sender, nameHash, name);
    }

    /// @notice Republishes the caller's key under a new password.
    ///
    /// @dev Only the account the keystore unlocks may call this, and reaching that account
    ///      requires the current password. So the old password authorises the change
    ///      without the contract ever seeing either one.
    ///
    ///      The front end is expected to encrypt the *same* private key it already holds.
    ///      Nothing here can verify that — the blob is opaque — but a student who publishes
    ///      a blob for a different key simply locks themselves out of an account they
    ///      still control by other means, which harms nobody else.
    function updateKeystore(
        uint256 classId,
        bytes32 nameHash,
        bytes calldata blob
    ) external {
        _requireClass(classId);

        Keystore storage keystore = _keystores[classId][nameHash];

        if (!keystore.exists) {
            revert SeatNotFound(classId, nameHash);
        }
        if (keystore.account != msg.sender) {
            revert NotSeatOwner(classId, nameHash, msg.sender);
        }
        if (blob.length == 0) {
            revert StudentKeystoreRequired();
        }

        keystore.blob = blob;

        emit KeystoreUpdated(classId, nameHash);
    }

    /// @notice Frees a name so it can be claimed again.
    ///
    /// @dev The only recovery path this system has, and it is a blunt one. A password
    ///      cannot be reset: nobody, including the teacher, can decrypt a keystore. What
    ///      the teacher can do is release the name so the student enrols afresh with a new
    ///      key and a new password.
    ///
    ///      WARNING: the balance stays with the abandoned account and is unreachable. In a
    ///      classroom that is recoverable in the only way that matters — the teacher mints
    ///      the participations again onto the new seat. On a network with real value it
    ///      would not be.
    ///
    ///      Also the answer to a student who enrolled under a classmate's name.
    function releaseSeat(
        uint256 classId,
        bytes32 nameHash
    ) external onlyClassTeacher(classId) {
        Keystore storage keystore = _keystores[classId][nameHash];

        if (!keystore.exists) {
            revert SeatNotFound(classId, nameHash);
        }

        address previous = keystore.account;

        _students[classId][keystore.seat].active = false;
        _enrolled[classId][previous] = false;
        // Frees the address to enrol again, here or elsewhere. Its balance stays behind and
        // stays unreachable -- see the warning above.
        delete _classOfStudent[previous];

        delete _keystores[classId][nameHash];

        emit SeatReleased(classId, nameHash, previous);
    }

    // ---------------------------------------------------------------------------------
    // Participations
    // ---------------------------------------------------------------------------------

    /// @notice Pays a student out of the teacher's balance for participating in class.
    /// @dev No longer mints. The teacher spends from the allocation the class was opened
    ///      with, so rewarding is bounded by money that already exists. Running dry reverts
    ///      with ERC20InsufficientBalance, and the answer is either to wait for redemptions
    ///      to come back or to call `fundClass`.
    /// @param classId Class the participation belongs to.
    /// @param student Address of the student being rewarded.
    /// @param amount Number of participations being credited.
    function rewardParticipation(
        uint256 classId,
        address student,
        uint256 amount
    ) external onlyClassTeacher(classId) {
        if (amount == 0) {
            revert RewardAmountMustBePositive();
        }
        if (!_enrolled[classId][student]) {
            revert NotEnrolled(classId, student);
        }

        _transfer(msg.sender, student, amount);

        emit ParticipationRewarded(classId, student, amount);
    }

    // ---------------------------------------------------------------------------------
    // Reward shop
    // ---------------------------------------------------------------------------------

    /// @notice Puts a new reward on a class's shelf.
    /// @param classId Class the reward belongs to.
    /// @param name Human readable label shown to students.
    /// @param cost Price in CCL.
    /// @param stock How many students may claim it.
    /// @return rewardId Id assigned to the new reward.
    function createReward(
        uint256 classId,
        string calldata name,
        uint256 cost,
        uint256 stock
    ) external onlyClassTeacher(classId) returns (uint256 rewardId) {
        if (bytes(name).length == 0) {
            revert RewardNameRequired();
        }
        if (cost == 0) {
            revert RewardCostMustBePositive();
        }
        if (stock == 0) {
            revert RewardStockMustBePositive();
        }

        rewardId = _rewards.length;

        _rewards.push(
            Reward({
                classId: classId,
                name: name,
                cost: cost,
                stock: stock,
                active: true
            })
        );
        _classRewards[classId].push(rewardId);

        emit RewardCreated(rewardId, classId, name, cost, stock);
    }

    /// @notice Takes a reward off the shelf, or puts it back.
    /// @dev Rewards are never deleted. Past redemptions must keep pointing at something.
    function setRewardActive(uint256 rewardId, bool active) external {
        if (rewardId >= _rewards.length) {
            revert RewardNotFound(rewardId);
        }

        // The reward carries its own class, so the teacher of that class — and only that
        // teacher — may retire it, without the caller having to name the class.
        uint256 classId = _rewards[rewardId].classId;
        if (_teacherOf[classId] != msg.sender) {
            revert NotClassTeacher(classId, msg.sender);
        }

        _rewards[rewardId].active = active;

        emit RewardActiveChanged(rewardId, active);
    }

    /// @notice Pays for a reward with the caller's participations.
    /// @dev Payment and intent travel in the same transaction. A bare transfer would
    ///      move the right amount while leaving no record of what it was meant to buy.
    ///      The cost goes back to the class's teacher rather than being burned, which is
    ///      what closes the circle: the same coins fund the next round of participations.
    ///      Reverts with ERC20InsufficientBalance when the student cannot afford it.
    /// @param rewardId Id of the reward being claimed.
    /// @return redemptionId Id assigned to the new redemption record.
    function redeem(uint256 rewardId) external returns (uint256 redemptionId) {
        if (rewardId >= _rewards.length) {
            revert RewardNotFound(rewardId);
        }

        Reward storage reward = _rewards[rewardId];
        uint256 classId = reward.classId;

        // A reward belongs to a class, so only that class's roster may claim it. Without
        // this a student could spend a balance earned in one course on another's prizes.
        if (!_enrolled[classId][msg.sender]) {
            revert NotEnrolled(classId, msg.sender);
        }
        if (!reward.active) {
            revert RewardNotAvailable(rewardId);
        }
        if (reward.stock == 0) {
            revert RewardOutOfStock(rewardId);
        }

        uint256 cost = reward.cost;

        reward.stock -= 1;

        redemptionId = _redemptions.length;

        _redemptions.push(
            Redemption({
                classId: classId,
                student: msg.sender,
                rewardId: rewardId,
                cost: cost,
                status: RedemptionStatus.Pending
            })
        );
        _classRedemptions[classId].push(redemptionId);

        _transfer(msg.sender, _teacherOf[classId], cost);

        emit RewardRedeemed(redemptionId, msg.sender, rewardId, cost);
    }

    /// @notice Confirms that the teacher handed the prize to the student.
    /// @dev Closes the loop opened by redeem(). The prize itself changes hands in the
    ///      classroom; this is the on-chain proof that it did.
    function fulfillRedemption(uint256 redemptionId) external {
        if (redemptionId >= _redemptions.length) {
            revert RedemptionNotFound(redemptionId);
        }

        Redemption storage redemption = _redemptions[redemptionId];

        // Only the teacher of the class the redemption belongs to confirms its delivery.
        if (_teacherOf[redemption.classId] != msg.sender) {
            revert NotClassTeacher(redemption.classId, msg.sender);
        }

        if (redemption.status != RedemptionStatus.Pending) {
            revert RedemptionAlreadyFulfilled(redemptionId);
        }

        redemption.status = RedemptionStatus.Fulfilled;

        emit RedemptionFulfilled(redemptionId, redemption.student);
    }

    // ---------------------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------------------

    /// @notice How many classes have ever been created.
    function classCount() external view returns (uint256) {
        return _classes.length;
    }

    /// @notice Every class, in id order.
    /// @dev Returned whole rather than one at a time. This chain has no Multicall3, so a
    ///      count plus an indexed getter costs one round trip per item; a classroom-sized
    ///      list fits comfortably in a single `eth_call`.
    function getClasses() external view returns (Class[] memory) {
        return _classes;
    }

    /// @notice Reads a single class.
    function getClass(uint256 classId) external view returns (Class memory) {
        _requireClass(classId);

        return _classes[classId];
    }

    /// @notice The roster of a class, including seats that were released.
    /// @dev Released seats are returned with `active == false` rather than omitted: they
    ///      still hold the balance the teacher may need to explain.
    function getStudents(
        uint256 classId
    ) external view returns (Student[] memory) {
        _requireClass(classId);

        return _students[classId];
    }

    /// @notice Whether an address is on a class roster.
    function isEnrolled(
        uint256 classId,
        address account
    ) external view returns (bool) {
        _requireClass(classId);

        return _enrolled[classId][account];
    }

    /// @notice The encrypted key published for a name, if that name was ever claimed.
    /// @dev What the sign-in screen reads. An empty `blob` means the name is free, which
    ///      is how the front end tells a new student from a returning one.
    function getKeystore(
        uint256 classId,
        bytes32 nameHash
    ) external view returns (Keystore memory) {
        _requireClass(classId);

        return _keystores[classId][nameHash];
    }

    /// @notice The encrypted key published for a teacher name, if it was ever registered.
    /// @dev What the teacher sign-in screen reads. `exists == false` means the name is free.
    function getTeacherKeystore(
        bytes32 nameHash
    ) external view returns (TeacherKeystore memory) {
        return _teacherKeystores[nameHash];
    }

    /// @notice Resolves a class name hash to its id, so a link can carry the name.
    /// @param classNameHash Hash of the name's slug, as computed by the front end.
    /// @return exists Whether any class claims that name.
    /// @return classId The class's id, meaningful only when `exists` is true.
    function classByNameHash(
        bytes32 classNameHash
    ) external view returns (bool exists, uint256 classId) {
        uint256 stored = _classByName[classNameHash];
        return (stored != 0, stored == 0 ? 0 : stored - 1);
    }

    /// @notice The teacher who administers a class.
    function teacherOf(uint256 classId) external view returns (address) {
        _requireClass(classId);

        return _teacherOf[classId];
    }

    /// @notice Every class a given teacher runs, in the order they opened them.
    /// @dev The teacher panel reads this instead of `getClasses`: a teacher sees only their
    ///      own classes, not every class every teacher on the contract has opened.
    function getClassesOf(
        address teacher
    ) external view returns (uint256[] memory ids, Class[] memory classes) {
        ids = _classesOf[teacher];
        classes = new Class[](ids.length);

        for (uint256 i = 0; i < ids.length; i++) {
            classes[i] = _classes[ids[i]];
        }
    }

    /// @notice Every reward on a class's shelf, active or not.
    function getRewards(
        uint256 classId
    ) external view returns (uint256[] memory ids, Reward[] memory rewards) {
        _requireClass(classId);

        ids = _classRewards[classId];
        rewards = new Reward[](ids.length);

        for (uint256 i = 0; i < ids.length; i++) {
            rewards[i] = _rewards[ids[i]];
        }
    }

    /// @notice How many rewards have ever been created, across every class.
    function rewardCount() external view returns (uint256) {
        return _rewards.length;
    }

    /// @notice Reads a single reward from the catalog.
    function getReward(uint256 rewardId) external view returns (Reward memory) {
        if (rewardId >= _rewards.length) {
            revert RewardNotFound(rewardId);
        }

        return _rewards[rewardId];
    }

    /// @notice Every redemption made in a class.
    function getRedemptions(
        uint256 classId
    )
        external
        view
        returns (uint256[] memory ids, Redemption[] memory redemptions)
    {
        _requireClass(classId);

        ids = _classRedemptions[classId];
        redemptions = new Redemption[](ids.length);

        for (uint256 i = 0; i < ids.length; i++) {
            redemptions[i] = _redemptions[ids[i]];
        }
    }

    /// @notice How many redemptions have ever been made, across every class.
    function redemptionCount() external view returns (uint256) {
        return _redemptions.length;
    }

    /// @notice Reads a single redemption record.
    function getRedemption(
        uint256 redemptionId
    ) external view returns (Redemption memory) {
        if (redemptionId >= _redemptions.length) {
            revert RedemptionNotFound(redemptionId);
        }

        return _redemptions[redemptionId];
    }

    // ---------------------------------------------------------------------------------
    // Internals
    // ---------------------------------------------------------------------------------

    function _requireClass(uint256 classId) private view {
        if (classId >= _classes.length) {
            revert ClassNotFound(classId);
        }
    }

    /// @dev Single choke point for the transfer policy. Every token movement reaches
    ///      this function: transfer, transferFrom, _mint and _burn alike. Enforcing the
    ///      rule here instead of in transfer() is what closes the approve/transferFrom
    ///      route that would otherwise let two students trade behind the teacher's back.
    ///
    ///      Classmates may now trade freely with each other. That is a deliberate change of
    ///      meaning: a balance no longer proves the holder earned it, because a student can
    ///      be handed CCL by a peer. CCL stopped being a receipt and became money.
    ///
    ///      What the rule enforces on STUDENTS is the class boundary. Each class is minted its
    ///      own supply, so a student-to-student transfer across classes would quietly move one
    ///      class's money into another. Since an address may hold at most one seat, "same
    ///      class" is a single lookup in `_classOfStudent`.
    ///
    ///      A teacher on either side is always allowed, and that is deliberately NOT fenced to
    ///      their own classes. It could be, but it would not buy the invariant it looks like it
    ///      buys: a teacher running two classes already holds one pooled balance for both, and
    ///      can mint more whenever they like. Half an invariant read as a whole one is worse
    ///      than none, so the honest rule is "teachers are trusted, students are not".
    ///
    ///      Teachers are identified by `_isTeacher` rather than by one global owner, because
    ///      every class has its own.
    ///
    ///      Minting and burning pass through untouched.
    function _update(address from, address to, uint256 value) internal override {
        bool isMint = from == address(0);
        bool isBurn = to == address(0);

        if (!isMint && !isBurn && !_isTeacher[from] && !_isTeacher[to]) {
            uint256 fromClass = _classOfStudent[from];

            // A 0 on either side means that account holds no seat at all, so the two can
            // never match and the transfer is refused — which is the behaviour we want.
            if (fromClass == 0 || fromClass != _classOfStudent[to]) {
                revert PeerTransferNotAllowed(from, to);
            }
        }

        super._update(from, to, value);
    }
}
