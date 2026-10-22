// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title ClassToken
/// @notice One contract per class: a whole-number (decimals 0) reward token whose owner is
///         fixed at creation. The owner mints and keeps a label-to-wallet roster; there is
///         deliberately no function to transfer or renounce ownership.
/// @dev Token core, roster, reward catalog, and the full order lifecycle: creation, expiry,
///      payment into escrow, delivery (burn), rejection and stale refunds.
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

    enum Status {
        None,
        Waiting,
        Paid,
        Delivered,
        Rejected,
        Expired,
        Refunded
    }

    struct Reward {
        string rewardName;
        uint128 price;
        uint32 available; // stored stock: expired-but-unreleased reservations are NOT counted
        uint32 reserved;
        uint32 redeemed;
        bool active;
    }

    /// @dev Fixed fields take three slots; `label` and `note` are dynamic.
    ///      Slot A: payer + rewardId + status + mismatch. Slot B: amount + createdAt.
    ///      Slot C: expiresAt + paidAt + refundableAt.
    struct Order {
        address payer;
        uint32 rewardId;
        Status status;
        bool mismatch;
        uint128 amount; // snapshot of the reward price at creation
        uint64 createdAt;
        uint64 expiresAt;
        uint64 paidAt;
        uint64 refundableAt; // zero until paid
        string label;
        string note;
    }

    struct OrderView {
        uint256 id;
        Status status; // the STORED status
        bool expired; // true only for a Waiting order that is past its expiry
        uint32 rewardId;
        uint128 amount;
        string label;
        string note;
        uint64 createdAt;
        uint64 expiresAt;
        uint64 paidAt;
        uint64 refundableAt;
        bool mismatch;
        address payer;
        address orderAddress;
        string payerLabel;
    }

    uint256 private constant MAX_LABEL_BYTES = 32;
    uint256 private constant MAX_NAME_BYTES = 64;
    uint256 private constant MAX_NOTE_BYTES = 140;
    uint256 private constant MIN_TTL = 60;
    uint256 private constant MAX_TTL = 30 days;
    /// @notice Upper bound for `expiredIds` arrays and for a `getOrders` page.
    uint256 public constant MAX_IDS = 50;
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

    Reward[] private rewards;
    Order[] private orders;
    /// @dev Order id + 1 keyed by the derived order address, so zero means "not an order".
    mapping(address orderAddress => uint256) private orderIdPlusOne;

    event MaxSupplyChanged(uint256 maxSupply);
    event StaleRefundWindowChanged(uint32 days_);
    event StudentSet(string label, address wallet);
    event RewardCreated(uint256 indexed rewardId, string rewardName, uint128 price, uint32 stock);
    event RewardUpdated(uint256 indexed rewardId, string rewardName, uint128 price, bool active);
    event RewardRestocked(uint256 indexed rewardId, uint32 added);
    event OrderCreated(
        uint256 indexed id,
        address orderAddr,
        uint32 rewardId,
        uint128 amount,
        string label,
        uint64 expiresAt
    );
    event OrderExpired(uint256 indexed id);
    event OrderPaid(
        uint256 indexed id,
        address indexed payer,
        uint128 amount,
        bool mismatch,
        uint64 refundableAt
    );
    event OrderDelivered(uint256 indexed id);
    event OrderRejected(uint256 indexed id, address refundTo, uint128 amount);
    event OrderRefunded(uint256 indexed id, address indexed payer, uint128 amount);

    error NotOwner();
    error InvalidAmount();
    error MaxSupplyExceeded();
    error MaxSupplyBelowSupply();
    error DirectEscrowTransfer();
    error InvalidLabel();
    error WalletAlreadyLinked();
    error InvalidWindow();
    error InvalidOwner();
    error InvalidName();
    error InvalidPrice();
    error InvalidTtl();
    error NoteTooLong();
    error UnknownLabel();
    error RewardNotFound();
    error RewardInactive();
    error OutOfStock();
    error OrderNotFound();
    error OrderNotPayable();
    error OrderHasExpired();
    error WrongAmount(uint256 expected, uint256 sent);
    error OrderNotSettleable();
    error NotStale();
    error MintToOrderAddress();
    error NotExpirable(uint256 id);
    error TooManyIds();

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

    // --------------------------------------------------------------- catalog

    function createReward(string calldata rewardName, uint128 price, uint32 stock) external onlyOwner {
        _checkRewardName(rewardName);
        if (price == 0) revert InvalidPrice();
        uint256 id = rewards.length;
        rewards.push(Reward(rewardName, price, stock, 0, 0, true));
        emit RewardCreated(id, rewardName, price, stock);
    }

    function _checkRewardName(string calldata rewardName) private pure {
        uint256 length = bytes(rewardName).length;
        if (length == 0 || length > MAX_NAME_BYTES) revert InvalidName();
    }

    /// @notice Stock is deliberately NOT a parameter: overwriting it would corrupt reservations.
    function updateReward(
        uint256 rewardId,
        string calldata rewardName,
        uint128 price,
        bool active
    ) external onlyOwner {
        if (rewardId >= rewards.length) revert RewardNotFound();
        _checkRewardName(rewardName);
        if (price == 0) revert InvalidPrice();
        Reward storage reward = rewards[rewardId];
        reward.rewardName = rewardName;
        reward.price = price;
        reward.active = active;
        emit RewardUpdated(rewardId, rewardName, price, active);
    }

    /// @notice Adds `add` units of stock. The checked addition reverts on uint32 overflow.
    function restock(uint256 rewardId, uint32 add) external onlyOwner {
        if (rewardId >= rewards.length) revert RewardNotFound();
        if (add == 0) revert InvalidAmount();
        rewards[rewardId].available += add;
        emit RewardRestocked(rewardId, add);
    }

    function rewardCount() external view returns (uint256) {
        return rewards.length;
    }

    /// @notice STORED stock. Waiting orders past their expiry still hold a reservation until
    ///         someone releases them; the dApp adds those back to show effective stock.
    function availableOf(uint256 rewardId) external view returns (uint32) {
        if (rewardId >= rewards.length) revert RewardNotFound();
        return rewards[rewardId].available;
    }

    /// @notice Paginated. `count` is capped at 50 and clamped to the end of the list.
    function getRewards(uint256 start, uint256 count) external view returns (Reward[] memory page) {
        uint256 total = rewards.length;
        if (start >= total) return page;
        if (count > MAX_IDS) count = MAX_IDS;
        if (count > total - start) count = total - start;
        page = new Reward[](count);
        for (uint256 i; i < count; ++i) page[i] = rewards[start + i];
    }

    // ---------------------------------------------------------------- orders

    /// @notice Creates a payment order and reserves one unit of stock. The chain validates, it
    ///         does not search: `expiredIds` are Waiting orders of THIS reward that the dApp
    ///         found expired off-chain. Each Waiting, expired id is marked Expired and released
    ///         before reserving. An id that is ALREADY Expired (same reward) is skipped, so a
    ///         third party running `expireOrders` first cannot make this call fail; a duplicate id
    ///         is skipped the same way. Any other invalid id (unknown, other reward, Waiting but
    ///         not yet expired, Paid or any other status) reverts with `NotExpirable(id)`.
    function createOrder(
        uint256 rewardId,
        string calldata label,
        string calldata note,
        uint256 ttl,
        uint256[] calldata expiredIds
    ) external onlyOwner returns (uint256 id, address orderAddr) {
        if (expiredIds.length > MAX_IDS) revert TooManyIds();
        if (rewardId >= rewards.length) revert RewardNotFound();
        if (labelIndex[keccak256(bytes(label))] == 0) revert UnknownLabel();
        if (bytes(note).length > MAX_NOTE_BYTES) revert NoteTooLong();
        if (ttl < MIN_TTL || ttl > MAX_TTL) revert InvalidTtl();

        Reward storage reward = rewards[rewardId];
        if (!reward.active) revert RewardInactive();

        for (uint256 i; i < expiredIds.length; ++i) {
            uint256 expiredId = expiredIds[i];
            if (expiredId >= orders.length) revert NotExpirable(expiredId);
            Order storage stale = orders[expiredId];
            if (stale.rewardId != rewardId) revert NotExpirable(expiredId);
            // Approved deviation (#514, griefing resistance): skipping instead of reverting.
            // Already Expired: someone ran `expireOrders` first and its stock is already
            // released. Skipping (instead of reverting) stops a third party from griefing the
            // teacher's transaction; only the Waiting -> Expired transition releases, so a
            // duplicate id can never release twice.
            if (stale.status == Status.Expired) continue;
            _expire(expiredId);
        }

        if (reward.available == 0) revert OutOfStock();
        reward.available -= 1;
        reward.reserved += 1;

        id = orders.length;
        uint64 expiresAt = uint64(block.timestamp + ttl);
        orders.push(
            Order({
                payer: address(0),
                rewardId: uint32(rewardId),
                status: Status.Waiting,
                mismatch: false,
                amount: reward.price,
                createdAt: uint64(block.timestamp),
                expiresAt: expiresAt,
                paidAt: 0,
                refundableAt: 0,
                label: label,
                note: note
            })
        );
        orderAddr = _deriveOrderAddress(id);
        orderIdPlusOne[orderAddr] = id + 1;

        emit OrderCreated(id, orderAddr, uint32(rewardId), reward.price, label, expiresAt);
    }

    /// @notice Permissionless. Marks the given Waiting, expired orders Expired and releases their
    ///         stock. Any invalid id reverts `NotExpirable(id)`: nothing is silently skipped.
    ///         No reward check: any reward's orders may be passed.
    function expireOrders(uint256[] calldata ids) external {
        if (ids.length > MAX_IDS) revert TooManyIds();
        for (uint256 i; i < ids.length; ++i) _expire(ids[i]);
    }

    /// @notice Burns the escrow of a Paid order and consumes its reservation for good.
    function deliverOrder(uint256 id) external onlyOwner {
        Order storage o = _settleable(id, Status.Paid);
        o.status = Status.Delivered;
        uint256 amount = o.amount;
        paidTotal -= amount;
        burned += amount;
        Reward storage reward = rewards[o.rewardId];
        // Checked on purpose: a Paid order always holds a reservation (reserved counts the
        // Waiting and Paid orders of the reward), so this is at least 1 and cannot underflow.
        reward.reserved -= 1;
        reward.redeemed += 1;
        // Base ERC-20 update: `_burn` would route through the `_update` override below.
        super._update(address(this), address(0), amount);
        emit OrderDelivered(id);
    }

    /// @notice Rejects a Waiting order (expired or not: no tokens move) or a Paid order (the
    ///         escrow goes back to the payer). Either way the reservation is released once.
    function rejectOrder(uint256 id) external onlyOwner {
        if (id >= orders.length) revert OrderNotFound();
        Order storage o = orders[id];
        address refundTo;
        uint128 amount;
        Status previous = o.status;
        if (previous != Status.Paid && previous != Status.Waiting) revert OrderNotSettleable();
        // State first, tokens last (same order as `refundStale`).
        o.status = Status.Rejected;
        _release(rewards[o.rewardId]);
        if (previous == Status.Paid) {
            refundTo = o.payer;
            amount = o.amount;
            paidTotal -= amount;
            super._update(address(this), refundTo, amount);
        }
        emit OrderRejected(id, refundTo, amount);
    }

    /// @notice Permissionless. Returns the escrow of a Paid order to its payer once the deadline
    ///         stored at payment time (`refundableAt`) has been reached.
    function refundStale(uint256 id) external {
        Order storage o = _settleable(id, Status.Paid);
        if (block.timestamp < o.refundableAt) revert NotStale();
        o.status = Status.Refunded;
        uint128 amount = o.amount;
        address payer = o.payer;
        paidTotal -= amount;
        _release(rewards[o.rewardId]);
        super._update(address(this), payer, amount);
        emit OrderRefunded(id, payer, amount);
    }

    function orderCount() external view returns (uint256) {
        return orders.length;
    }

    function orderAddressOf(uint256 id) external view returns (address) {
        if (id >= orders.length) revert OrderNotFound();
        return _deriveOrderAddress(id);
    }

    function orderIdOf(address orderAddress) external view returns (uint256) {
        uint256 plusOne = orderIdPlusOne[orderAddress];
        if (plusOne == 0) revert OrderNotFound();
        return plusOne - 1;
    }

    /// @notice Paginated. `count` is capped at 50 and clamped to the end of the list.
    function getOrders(uint256 start, uint256 count) external view returns (OrderView[] memory page) {
        uint256 total = orders.length;
        if (start >= total) return page;
        if (count > MAX_IDS) count = MAX_IDS;
        if (count > total - start) count = total - start;
        page = new OrderView[](count);
        for (uint256 i; i < count; ++i) page[i] = _orderView(start + i);
    }

    function _orderView(uint256 id) private view returns (OrderView memory v) {
        Order storage o = orders[id];
        v.id = id;
        v.status = o.status;
        v.expired = o.status == Status.Waiting && _isExpired(o);
        v.rewardId = o.rewardId;
        v.amount = o.amount;
        v.label = o.label;
        v.note = o.note;
        v.createdAt = o.createdAt;
        v.expiresAt = o.expiresAt;
        v.paidAt = o.paidAt;
        v.refundableAt = o.refundableAt;
        v.mismatch = o.mismatch;
        v.payer = o.payer;
        v.orderAddress = _deriveOrderAddress(id);
        uint256 position = walletIndex[o.payer];
        if (o.payer != address(0) && position != 0) v.payerLabel = students[position - 1].label;
    }

    /// @dev The single expiry boundary: an order is expired from `expiresAt` onwards.
    function _isExpired(Order storage o) private view returns (bool) {
        return block.timestamp >= o.expiresAt;
    }

    /// @dev Validates one id, marks it Expired and releases its reservation. Returns its reward.
    function _expire(uint256 id) private returns (uint256 rewardId) {
        if (id >= orders.length) revert NotExpirable(id);
        Order storage o = orders[id];
        if (o.status != Status.Waiting || !_isExpired(o)) revert NotExpirable(id);
        o.status = Status.Expired;
        rewardId = o.rewardId;
        _release(rewards[rewardId]);
        emit OrderExpired(id);
    }

    function _settleable(uint256 id, Status expected) private view returns (Order storage o) {
        if (id >= orders.length) revert OrderNotFound();
        o = orders[id];
        if (o.status != expected) revert OrderNotSettleable();
    }

    /// @dev Saturating on both sides so a release can never revert.
    function _release(Reward storage reward) private {
        if (reward.reserved > 0) reward.reserved -= 1;
        if (reward.available < type(uint32).max) reward.available += 1;
    }

    /// @dev Keyless address, unique per (class, order id).
    function _deriveOrderAddress(uint256 id) private view returns (address) {
        return address(uint160(uint256(keccak256(abi.encode(bytes1(0xCC), address(this), id)))));
    }

    // ---------------------------------------------------------------- hooks

    /// @dev Every mint, burn and transfer passes through here. Branch order:
    ///      1. `to` is the class itself: revert `DirectEscrowTransfer`, so the contract balance is
    ///         only ever escrow and always equals `paidTotal`.
    ///      2. `to` is not an order address: plain ERC-20 move.
    ///      3. `to` is an order address: a mint reverts `MintToOrderAddress`; otherwise this is a
    ///         payment, checked in this order: Expired or Waiting-past-expiry `OrderHasExpired`,
    ///         any other non-Waiting status `OrderNotPayable`, wrong value `WrongAmount`.
    ///      A payment is escrowed in two hops (payer to order address, then order address to the
    ///      class) so the payer's wallet logs a Transfer to the exact address it typed or scanned,
    ///      while the tokens end up held by the class. `refundableAt` is snapshotted from
    ///      `staleRefundWindow` at this moment, so each payer has a deterministic deadline that
    ///      later window changes (by the owner) can neither shorten nor extend.
    ///      Settlement moves (deliver, reject, stale refund) call `super._update` directly and so
    ///      never reach this override.
    function _update(address from, address to, uint256 value) internal override {
        if (to == address(this)) revert DirectEscrowTransfer();
        uint256 plusOne = orderIdPlusOne[to];
        if (plusOne == 0) {
            super._update(from, to, value);
            return;
        }
        if (from == address(0)) revert MintToOrderAddress();

        uint256 id = plusOne - 1;
        Order storage o = orders[id];
        Status status = o.status;
        if (status == Status.Expired || (status == Status.Waiting && _isExpired(o))) {
            revert OrderHasExpired();
        }
        if (status != Status.Waiting) revert OrderNotPayable();
        if (value != o.amount) revert WrongAmount(o.amount, value);

        // Two hops, so the payer's Transfer log shows the address they typed.
        super._update(from, to, value);
        super._update(to, address(this), value);
        paidTotal += value;

        // The mismatch is judged now, against the roster as it is at payment time.
        uint256 position = labelIndex[keccak256(bytes(o.label))];
        address expected = position == 0 ? address(0) : students[position - 1].wallet;
        bool mismatch = expected != address(0) && expected != from;

        uint64 refundableAt = uint64(block.timestamp + staleRefundWindow);
        o.status = Status.Paid;
        o.payer = from;
        o.mismatch = mismatch;
        o.paidAt = uint64(block.timestamp);
        o.refundableAt = refundableAt;
        emit OrderPaid(id, from, o.amount, mismatch, refundableAt);
    }
}
