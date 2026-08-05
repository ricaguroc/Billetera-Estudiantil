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
/// @dev Ownership is two-step (`Ownable2Step`): handing the class over to another teacher
///      requires the new one to accept, so a mistyped address cannot orphan the contract.
contract CriptoClaseToken is ERC20Capped, Ownable2Step {
    /// @notice An item the teacher offers in exchange for participations.
    struct Reward {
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
        address student;
        uint256 rewardId;
        uint256 cost;
        RedemptionStatus status;
    }

    /// @notice A student's self-declared name, bound to the address they sign with.
    /// @dev The name is a label for the teacher's convenience, never a credential. Anyone
    ///      may claim any name; what identifies a student is the key they hold, and the
    ///      prize is handed over in person, where the teacher sees who is collecting it.
    struct Student {
        address account;
        string name;
    }

    /// @dev Position in the array is the id. Nothing is ever removed, so ids are stable.
    Reward[] private _rewards;
    Redemption[] private _redemptions;
    Student[] private _students;

    /// @dev Kept alongside the array because the array cannot be searched cheaply.
    mapping(address => bool) private _registered;

    /// @notice Rewarding zero tokens would only produce a meaningless entry in the history.
    error RewardAmountMustBePositive();

    /// @notice Tokens may only move between the teacher and a student, never between students.
    error PeerTransferNotAllowed(address from, address to);

    error RewardNameRequired();
    error RewardCostMustBePositive();
    error RewardStockMustBePositive();
    error RewardNotFound(uint256 rewardId);
    error RewardNotAvailable(uint256 rewardId);
    error RewardOutOfStock(uint256 rewardId);
    error RedemptionNotFound(uint256 redemptionId);
    error RedemptionAlreadyFulfilled(uint256 redemptionId);
    error StudentNameRequired();
    error StudentAlreadyRegistered(address account);
    error StudentNotFound(uint256 index);

    /// @notice Emitted when the teacher rewards a student for participating in class.
    /// @dev ERC20 already emits Transfer on mint, but that log cannot express intent.
    ///      This is the event the class history is actually built from.
    event ParticipationRewarded(address indexed student, uint256 amount);

    event RewardCreated(
        uint256 indexed rewardId,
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

    /// @notice Emitted when a student puts a name to their address.
    event StudentRegistered(address indexed account, string name);

    /// @param teacher Address that owns the contract and acts as the teacher.
    /// @param maxSupply Total participations that may ever exist. Immutable once deployed.
    constructor(
        address teacher,
        uint256 maxSupply
    ) ERC20("CriptoClase", "CCL") ERC20Capped(maxSupply) Ownable(teacher) {}

    /// @notice CCL is indivisible: half a class participation does not exist.
    /// @dev Overriding ERC20's default of 18 makes the invalid state unrepresentable.
    function decimals() public pure override returns (uint8) {
        return 0;
    }

    /// @notice Puts a name to the caller's address so the teacher can reward a person
    ///         instead of a hex string.
    /// @dev Deliberately open to anyone: the network itself decides who may reach this
    ///      contract. Registering grants nothing — no tokens, no privileges — so there is
    ///      nothing to gain by registering as somebody else.
    ///
    ///      A name cannot be changed afterwards. Students derive their key from their own
    ///      name, so a different name is a different address by construction; letting the
    ///      label drift from the key that produced it would only ever mislead the teacher.
    /// @param name Display name, as the student typed it.
    function register(string calldata name) external {
        if (bytes(name).length == 0) {
            revert StudentNameRequired();
        }
        if (_registered[msg.sender]) {
            revert StudentAlreadyRegistered(msg.sender);
        }

        _registered[msg.sender] = true;

        _students.push(Student({account: msg.sender, name: name}));

        emit StudentRegistered(msg.sender, name);
    }

    /// @notice Mints tokens to a student in exchange for participating in class.
    /// @dev Reverts on a zero address receiver (ERC20InvalidReceiver) and once the
    ///      cap is reached (ERC20ExceededCap); both checks live in OpenZeppelin.
    /// @param student Address of the student being rewarded.
    /// @param amount Number of participations being credited.
    function rewardParticipation(
        address student,
        uint256 amount
    ) external onlyOwner {
        if (amount == 0) {
            revert RewardAmountMustBePositive();
        }

        _mint(student, amount);

        emit ParticipationRewarded(student, amount);
    }

    /// @notice Puts a new reward on the shop's shelf.
    /// @param name Human readable label shown to students.
    /// @param cost Price in CCL.
    /// @param stock How many students may claim it.
    /// @return rewardId Id assigned to the new reward.
    function createReward(
        string calldata name,
        uint256 cost,
        uint256 stock
    ) external onlyOwner returns (uint256 rewardId) {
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
            Reward({name: name, cost: cost, stock: stock, active: true})
        );

        emit RewardCreated(rewardId, name, cost, stock);
    }

    /// @notice Takes a reward off the shelf, or puts it back.
    /// @dev Rewards are never deleted. Past redemptions must keep pointing at something.
    function setRewardActive(
        uint256 rewardId,
        bool active
    ) external onlyOwner {
        if (rewardId >= _rewards.length) {
            revert RewardNotFound(rewardId);
        }

        _rewards[rewardId].active = active;

        emit RewardActiveChanged(rewardId, active);
    }

    /// @notice Pays for a reward with the caller's participations.
    /// @dev Payment and intent travel in the same transaction. A bare transfer would
    ///      move the right amount while leaving no record of what it was meant to buy.
    ///      The tokens are burned rather than sent to the teacher, so totalSupply keeps
    ///      meaning "participations earned but not yet spent".
    ///      Reverts with ERC20InsufficientBalance when the student cannot afford it.
    /// @param rewardId Id of the reward being claimed.
    /// @return redemptionId Id assigned to the new redemption record.
    function redeem(uint256 rewardId) external returns (uint256 redemptionId) {
        if (rewardId >= _rewards.length) {
            revert RewardNotFound(rewardId);
        }

        Reward storage reward = _rewards[rewardId];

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
                student: msg.sender,
                rewardId: rewardId,
                cost: cost,
                status: RedemptionStatus.Pending
            })
        );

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

    /// @notice Whether an address has already put a name to itself.
    /// @dev The dApp reads this to decide between registering and simply signing the
    ///      student in, so a returning student is never asked to register twice.
    function isRegistered(address account) external view returns (bool) {
        return _registered[account];
    }

    /// @notice How many students have registered.
    function studentCount() external view returns (uint256) {
        return _students.length;
    }

    /// @notice Reads a single student from the class roster.
    function getStudent(uint256 index) external view returns (Student memory) {
        if (index >= _students.length) {
            revert StudentNotFound(index);
        }

        return _students[index];
    }

    /// @notice How many rewards have ever been created.
    function rewardCount() external view returns (uint256) {
        return _rewards.length;
    }

    /// @notice Reads a single reward from the catalog.
    function getReward(
        uint256 rewardId
    ) external view returns (Reward memory) {
        if (rewardId >= _rewards.length) {
            revert RewardNotFound(rewardId);
        }

        return _rewards[rewardId];
    }

    /// @notice How many redemptions have ever been made.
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
