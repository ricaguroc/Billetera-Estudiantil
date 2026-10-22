// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title ClassToken
/// @notice One contract per class: a whole-number (decimals 0) reward token whose owner is
///         fixed at creation. The owner mints and keeps a label-to-wallet roster; there is
///         deliberately no function to transfer or renounce ownership.
/// @dev Slice 1a: token core and roster. Catalog and payment orders extend this contract.
///      "alias" is a reserved Solidity keyword, so the roster identifier is `label`.
contract ClassToken is ERC20 {
    struct Student {
        string label;
        address wallet; // zero when the label is unlinked
    }

    /// @dev Field names avoid `totalSupply` and `maxSupply` so nothing shadows the ERC-20
    ///      function or the state variable. Remaining capacity is `cap - supply`.
    struct Stats {
        uint256 cap;
        uint256 mintedTotal;
        uint256 burnedTotal;
        uint256 supply;
        uint256 escrow;
        uint256 escrowBalance;
        uint32 refundWindow;
    }

    uint256 private constant MAX_LABEL_BYTES = 32;
    uint32 private constant MIN_WINDOW_DAYS = 30;
    uint32 private constant MAX_WINDOW_DAYS = 180;

    address public immutable owner;

    uint256 public maxSupply;
    /// @notice Cumulative amount ever minted. Dashboard only: the cap uses total supply.
    uint256 public minted;
    /// @notice Cumulative amount burned by deliveries.
    uint256 public burned;
    /// @notice Amount held in escrow for paid, undelivered orders.
    uint256 public paidTotal;
    /// @notice Seconds a paid order waits before anyone may refund it. Applies to FUTURE payments only.
    uint32 public staleRefundWindow = 30 days;

    Student[] private students;
    /// @dev Both indexes are position + 1, so zero means "absent".
    mapping(bytes32 labelHash => uint256) private labelIndex;
    mapping(address wallet => uint256) private walletIndex;

    event MaxSupplyChanged(uint256 maxSupply);
    event StaleRefundWindowChanged(uint32 days_);
    event StudentSet(string label, address wallet);

    error NotOwner();
    error InvalidAmount();
    error MaxSupplyExceeded();
    error MaxSupplyBelowSupply();
    error DirectEscrowTransfer();
    error InvalidLabel();
    error WalletAlreadyLinked();
    error InvalidWindow();
    error InvalidOwner();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(
        string memory name_,
        string memory symbol_,
        uint256 maxSupply_,
        address owner_
    ) ERC20(name_, symbol_) {
        if (owner_ == address(0)) revert InvalidOwner();
        owner = owner_;
        maxSupply = maxSupply_;
    }

    function decimals() public pure override returns (uint8) {
        return 0;
    }

    // ---------------------------------------------------------------- supply

    function mint(address to, uint256 amount) external onlyOwner {
        if (amount == 0) revert InvalidAmount();
        // Written as a subtraction so it cannot overflow: totalSupply() <= maxSupply always
        // holds because setMaxSupply refuses to go below the live supply.
        if (amount > maxSupply - totalSupply()) revert MaxSupplyExceeded();
        minted += amount;
        _mint(to, amount);
    }

    function setMaxSupply(uint256 value) external onlyOwner {
        if (value < totalSupply()) revert MaxSupplyBelowSupply();
        maxSupply = value;
        emit MaxSupplyChanged(value);
    }

    function setStaleRefundWindow(uint32 days_) external onlyOwner {
        if (days_ < MIN_WINDOW_DAYS || days_ > MAX_WINDOW_DAYS) revert InvalidWindow();
        staleRefundWindow = days_ * 1 days;
        emit StaleRefundWindowChanged(days_);
    }

    function stats() external view returns (Stats memory) {
        return
            Stats({
                cap: maxSupply,
                mintedTotal: minted,
                burnedTotal: burned,
                supply: totalSupply(),
                escrow: paidTotal,
                escrowBalance: balanceOf(address(this)),
                refundWindow: staleRefundWindow
            });
    }

    // ---------------------------------------------------------------- roster

    /// @notice Links a label to a wallet (upsert). Wallet zero unlinks. Labels are immutable
    ///         and are NOT normalized here: lowercasing and trimming is the dApp's job.
    function setStudent(string calldata label, address wallet) external onlyOwner {
        uint256 length = bytes(label).length;
        if (length == 0 || length > MAX_LABEL_BYTES) revert InvalidLabel();

        bytes32 key = keccak256(bytes(label));
        uint256 position = labelIndex[key];

        bool isNew = position == 0;
        if (isNew) {
            students.push(Student(label, address(0)));
            position = students.length;
            labelIndex[key] = position;
        }

        Student storage entry = students[position - 1];
        address previous = entry.wallet;
        // Same wallet on an existing label: nothing to change, nothing to emit.
        if (!isNew && previous == wallet) return;

        if (wallet != address(0)) {
            uint256 linked = walletIndex[wallet];
            if (linked != 0 && linked != position) revert WalletAlreadyLinked();
            walletIndex[wallet] = position;
        }
        if (previous != address(0) && previous != wallet) delete walletIndex[previous];

        entry.wallet = wallet;
        emit StudentSet(label, wallet);
    }

    function studentCount() external view returns (uint256) {
        return students.length;
    }

    function getStudents(uint256 start, uint256 count) external view returns (Student[] memory page) {
        uint256 total = students.length;
        if (start >= total) return page;
        if (count > total - start) count = total - start;
        page = new Student[](count);
        for (uint256 i; i < count; ++i) page[i] = students[start + i];
    }

    function labelOfWallet(address wallet) external view returns (string memory) {
        uint256 position = walletIndex[wallet];
        return position == 0 ? "" : students[position - 1].label;
    }

    // ---------------------------------------------------------------- hooks

    /// @dev Skeleton: the only rule is that nobody may push tokens into the contract's own
    ///      balance, which is reserved for escrow. Settlement moves (later slices) call
    ///      `super._update` directly and so never reach this guard.
    function _update(address from, address to, uint256 value) internal override {
        if (to == address(this)) revert DirectEscrowTransfer();
        super._update(from, to, value);
    }
}
