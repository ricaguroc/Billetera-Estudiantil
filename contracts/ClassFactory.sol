// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ClassToken} from "./ClassToken.sol";

/// @title ClassFactory
/// @notice Deployed once. Creates one independent ClassToken per class and keeps the registry.
///         Creation is gated by invite codes (stored as hashes, each with a remaining-uses
///         counter) and by a per-teacher class cap. The admin only manages codes and the cap:
///         it has no power over any class, and there is no path to transfer a class.
/// @dev Residual risk (accepted): the plain invite code is visible in calldata once used, so
///      anyone could replay it while uses remain. Mitigation: use counters, the per-teacher
///      cap, and admin rotation/disable.
///      The class cap is enforced per WALLET: a code holder can use several wallets, which is
///      the same residual risk as the replayable code above.
contract ClassFactory is Ownable2Step {
    struct ClassInfo {
        address cls;
        string name;
        string symbol;
        uint64 createdAt;
    }

    uint256 private constant MAX_NAME_BYTES = 32;
    /// @dev MetaMask rejects longer token symbols.
    uint256 private constant MAX_SYMBOL_BYTES = 11;

    /// @notice Remaining creations allowed per code hash. Zero means disabled or exhausted.
    mapping(bytes32 codeHash => uint32) public inviteUsesOf;
    uint32 public maxClassesPerTeacher = 5;

    ClassInfo[] private classes;
    /// @dev Source of truth for the per-teacher cap. Distinct from the `classesOf` view.
    mapping(address teacher => ClassInfo[]) private _classesByTeacher;
    mapping(address cls => bool) public isClass;

    event InviteCodeSet(bytes32 indexed hash, uint32 uses);
    event MaxClassesPerTeacherChanged(uint32 max);
    event ClassCreated(
        address indexed teacher,
        address indexed cls,
        bytes32 indexed codeHash,
        string name,
        string symbol,
        uint256 maxSupply
    );

    error InvalidInviteCode();
    error InvalidClassParams();
    error ClassLimitReached();
    error RenounceDisabled();

    constructor(address admin) Ownable(admin) {}

    /// @notice Enable a code with `uses` creations left, or disable it with zero.
    /// @dev This SETS the remaining uses; it does not add to them.
    function setInviteCode(bytes32 hash, uint32 uses) external onlyOwner {
        inviteUsesOf[hash] = uses;
        emit InviteCodeSet(hash, uses);
    }

    /// @notice Per-wallet cap on classes. Setting it to zero acts as a kill switch for new
    ///         classes; existing classes keep working.
    function setMaxClassesPerTeacher(uint32 max) external onlyOwner {
        maxClassesPerTeacher = max;
        emit MaxClassesPerTeacherChanged(max);
    }

    /// @notice The caller becomes the fixed owner of the new class.
    function createClass(
        string calldata code,
        string calldata name_,
        string calldata symbol_,
        uint256 maxSupply_
    ) external returns (address) {
        bytes32 codeHash = keccak256(bytes(code));
        if (inviteUsesOf[codeHash] == 0) revert InvalidInviteCode();

        uint256 nameLen = bytes(name_).length;
        uint256 symbolLen = bytes(symbol_).length;
        if (
            nameLen == 0 || nameLen > MAX_NAME_BYTES || symbolLen == 0 || symbolLen > MAX_SYMBOL_BYTES
                || maxSupply_ == 0
        ) revert InvalidClassParams();

        ClassInfo[] storage mine = _classesByTeacher[msg.sender];
        if (mine.length >= maxClassesPerTeacher) revert ClassLimitReached();

        inviteUsesOf[codeHash] -= 1;

        address cls = address(new ClassToken(name_, symbol_, maxSupply_, msg.sender));
        ClassInfo memory info = ClassInfo(cls, name_, symbol_, uint64(block.timestamp));
        classes.push(info);
        mine.push(info);
        isClass[cls] = true;

        emit ClassCreated(msg.sender, cls, codeHash, name_, symbol_, maxSupply_);
        return cls;
    }

    function classCount() external view returns (uint256) {
        return classes.length;
    }

    /// @notice Classes of one teacher, in creation order (bounded by the per-teacher cap).
    function classesOf(address teacher) external view returns (ClassInfo[] memory) {
        return _classesByTeacher[teacher];
    }

    /// @notice Paginated registry. Out-of-range requests are clamped.
    function allClasses(uint256 start, uint256 count) external view returns (ClassInfo[] memory page) {
        uint256 total = classes.length;
        if (start >= total) return new ClassInfo[](0);
        uint256 end = start + count;
        if (end > total || end < start) end = total;
        page = new ClassInfo[](end - start);
        for (uint256 i = start; i < end; i++) {
            page[i - start] = classes[i];
        }
    }

    /// @dev The admin must never be lost by accident.
    function renounceOwnership() public view override onlyOwner {
        revert RenounceDisabled();
    }
}
