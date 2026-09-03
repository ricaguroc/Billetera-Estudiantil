// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Capped} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Capped.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";

/// @title CriptoClaseToken (CCL)
/// @notice Educational participation rewards token with an on-chain reward shop.
///         One CCL represents exactly one class participation validated by the teacher.
///         It carries no economic value and is not intended for trading on any market.
/// @dev Ownership is two-step (`Ownable2Step`): handing the contract over to another
///      teacher requires the new one to accept, so a mistyped address cannot orphan it.
///
///      A single deployment hosts many classes. A class is the unit that matters to a
///      teacher — its own roster, its own catalog, its own supply cap — while the token
///      itself stays one ERC20, because a student earning in two classes simply holds two
///      accounts (see the keystore section below) and their balances never mix.
contract CriptoClaseToken is ERC20Capped, Ownable2Step {
    /// @notice A course the teacher runs. Position in the array is the id.
    /// @dev `minted` only ever grows, including when tokens are later burned to pay for a
    ///      reward. `cap` therefore means "participations this class may ever issue", not
    ///      "participations currently outstanding". That is the stricter reading and the
    ///      one a teacher expects; note it deliberately differs from `ERC20Capped`, whose
    ///      cap is checked against `totalSupply()` and so relaxes every time a token burns.
    struct Class {
        string name;
        uint256 cap;
        uint256 minted;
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

    /// @notice Rewarding zero tokens would only produce a meaningless entry in the history.
    error RewardAmountMustBePositive();

    /// @notice Tokens may only move between the teacher and a student, never between students.
    error PeerTransferNotAllowed(address from, address to);

    error ClassNameRequired();
    error ClassCapMustBePositive();
    error ClassNotFound(uint256 classId);
    error ClassClosed(uint256 classId);
    error ClassCapExceeded(uint256 classId, uint256 cap, uint256 attempted);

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
    error NameAlreadyTaken(uint256 classId, bytes32 nameHash);
    error SeatNotFound(uint256 classId, bytes32 nameHash);
    error AccountAlreadyEnrolled(uint256 classId, address account);
    error NotSeatOwner(uint256 classId, bytes32 nameHash, address caller);
    error NotEnrolled(uint256 classId, address account);

    event ClassCreated(uint256 indexed classId, string name, uint256 cap);
    event ClassOpenChanged(uint256 indexed classId, bool open);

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

    /// @param teacher Address that owns the contract and acts as the teacher.
    /// @param maxSupply Ceiling across every class. Immutable once deployed; the
    ///        per-class caps set in `createClass` sit underneath it.
    constructor(
        address teacher,
        uint256 maxSupply
    ) ERC20("CriptoClase", "CCL") ERC20Capped(maxSupply) Ownable(teacher) {}

    /// @notice CCL is indivisible: half a class participation does not exist.
    /// @dev Overriding ERC20's default of 18 makes the invalid state unrepresentable.
    function decimals() public pure override returns (uint8) {
        return 0;
    }

    // ---------------------------------------------------------------------------------
    // Classes
    // ---------------------------------------------------------------------------------

    /// @notice Opens a new class.
    /// @param name Label shown to the teacher, e.g. "3ro B - Matematica".
    /// @param cap Participations this class may ever issue.
    /// @return classId Id assigned to the new class.
    function createClass(
        string calldata name,
        uint256 cap
    ) external onlyOwner returns (uint256 classId) {
        if (bytes(name).length == 0) {
            revert ClassNameRequired();
        }
        if (cap == 0) {
            revert ClassCapMustBePositive();
        }

        classId = _classes.length;

        _classes.push(Class({name: name, cap: cap, minted: 0, open: true}));

        emit ClassCreated(classId, name, cap);
    }

    /// @notice Closes a class to new enrolments, or reopens it.
    /// @dev Closing does not freeze the class: students already on the roster keep
    ///      earning and redeeming. It only stops new seats being taken, which is what a
    ///      teacher wants once the term has started.
    function setClassOpen(uint256 classId, bool open) external onlyOwner {
        _requireClass(classId);

        _classes[classId].open = open;

        emit ClassOpenChanged(classId, open);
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
    function releaseSeat(uint256 classId, bytes32 nameHash) external onlyOwner {
        _requireClass(classId);

        Keystore storage keystore = _keystores[classId][nameHash];

        if (!keystore.exists) {
            revert SeatNotFound(classId, nameHash);
        }

        address previous = keystore.account;

        _students[classId][keystore.seat].active = false;
        _enrolled[classId][previous] = false;

        delete _keystores[classId][nameHash];

        emit SeatReleased(classId, nameHash, previous);
    }

    // ---------------------------------------------------------------------------------
    // Participations
    // ---------------------------------------------------------------------------------

    /// @notice Mints tokens to a student in exchange for participating in class.
    /// @dev Reverts on a zero address receiver (ERC20InvalidReceiver) and once the global
    ///      ceiling is reached (ERC20ExceededCap); both checks live in OpenZeppelin. The
    ///      per-class cap is checked here, before either of them.
    /// @param classId Class the participation belongs to.
    /// @param student Address of the student being rewarded.
    /// @param amount Number of participations being credited.
    function rewardParticipation(
        uint256 classId,
        address student,
        uint256 amount
    ) external onlyOwner {
        _requireClass(classId);

        if (amount == 0) {
            revert RewardAmountMustBePositive();
        }
        if (!_enrolled[classId][student]) {
            revert NotEnrolled(classId, student);
        }

        Class storage class_ = _classes[classId];
        uint256 minted = class_.minted + amount;

        if (minted > class_.cap) {
            revert ClassCapExceeded(classId, class_.cap, minted);
        }

        class_.minted = minted;

        _mint(student, amount);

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
    ) external onlyOwner returns (uint256 rewardId) {
        _requireClass(classId);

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
    function setRewardActive(uint256 rewardId, bool active) external onlyOwner {
        if (rewardId >= _rewards.length) {
            revert RewardNotFound(rewardId);
        }

        _rewards[rewardId].active = active;

        emit RewardActiveChanged(rewardId, active);
    }

    /// @notice Pays for a reward with the caller's participations.
    /// @dev Payment and intent travel in the same transaction. A bare transfer would
    ///      move the right amount while leaving no record of what it was meant to buy.
    ///      The tokens are burned rather than sent to the teacher, so a balance keeps
    ///      meaning "participations earned but not yet spent".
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

        _burn(msg.sender, cost);

        emit RewardRedeemed(redemptionId, msg.sender, rewardId, cost);
    }

    /// @notice Confirms that the teacher handed the prize to the student.
    /// @dev Closes the loop opened by redeem(). The prize itself changes hands in the
    ///      classroom; this is the on-chain proof that it did.
    function fulfillRedemption(uint256 redemptionId) external onlyOwner {
        if (redemptionId >= _redemptions.length) {
            revert RedemptionNotFound(redemptionId);
        }

        Redemption storage redemption = _redemptions[redemptionId];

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
    ///      One CCL means one participation validated by the teacher. If students could
    ///      trade with each other, a balance would no longer prove anything was earned.
    ///
    ///      Minting and burning pass through untouched: minting is already restricted to
    ///      the teacher by rewardParticipation, and burning is how redemptions are paid.
    function _update(address from, address to, uint256 value) internal override {
        bool isMint = from == address(0);
        bool isBurn = to == address(0);
        address teacher = owner();

        if (!isMint && !isBurn && from != teacher && to != teacher) {
            revert PeerTransferNotAllowed(from, to);
        }

        super._update(from, to, value);
    }
}
