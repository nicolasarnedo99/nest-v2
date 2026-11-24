// SPDX-License-Identifier: MIT
pragma solidity 0.8.4;

import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/token/ERC1155/ERC1155.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "./StockSeller.sol";

/// The part of Chainlink's AggregatorV3Interface this seller reads.
interface AggregatorV3 {
    function decimals() external view returns (uint8);

    function latestRoundData()
        external
        view
        returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound);
}

/// IndexSeller priced by Chainlink at the moment of each buy instead of at a price the owner typed in.
///
/// Orders, nonces, signatures, the two-argument buy, ERC-1155 balances and the Bought event are IndexSeller's, so a
/// buyer signs and the phone sends exactly what it does there. Chainlink pushes its prices on-chain itself, so a buy
/// carries no price update and nobody pays a fee for one.
///
/// shortcut: a feed only updates when the price moves past its deviation threshold (0.5% for Coinbase's equity feeds on
/// Base) or its heartbeat passes (24 h), so a price within maxAge can be up to that threshold off the market, and the
/// signed order bounds what is paid, not the price. Fine for a demo index; have the buyer sign a minimum share amount
/// before this prices anything real.
contract ChainlinkIndexSeller is ERC1155, Ownable {
    IReceiveWithAuthorization public immutable paymentToken;
    uint256 public immutable maxAge; // seconds a Chainlink answer may be old at the moment of the buy

    struct Listing {
        address marketFeed; // Chainlink "Coinbase X", which updates on US-equity 24/5 hours only; 0 = not listed
        address alwaysOnFeed; // Chainlink "Coinbase X (24/7)", used while the market feed is stale; 0 = none
        string name;
        string symbol;
    }

    mapping(uint16 => Listing) public listings;

    /// One Chainlink answer, as the buy used it.
    struct Price {
        address feed;
        int256 answer;
        uint8 decimals;
        uint256 updatedAt;
    }

    event Listed(uint16 indexed company, string name, string symbol, address marketFeed, address alwaysOnFeed);
    event Bought(address indexed buyer, uint16 indexed company, bytes32 indexed orderId, uint256 paid, uint256 shares);
    event PricedAt(bytes32 indexed orderId, address feed, int256 answer, uint8 decimals, uint256 updatedAt);
    event Withdrawn(address indexed to, uint256 amount);

    constructor(address paymentToken_, uint256 maxAge_) ERC1155("") {
        paymentToken = IReceiveWithAuthorization(paymentToken_);
        maxAge = maxAge_;
    }

    function list(
        uint16[] calldata ids,
        string[] calldata names,
        string[] calldata symbols,
        address[] calldata marketFeeds,
        address[] calldata alwaysOnFeeds
    ) external onlyOwner {
        require(
            ids.length == names.length && ids.length == symbols.length && ids.length == marketFeeds.length
                && ids.length == alwaysOnFeeds.length,
            "length mismatch"
        );
        for (uint256 i = 0; i < ids.length; i++) {
            require(marketFeeds[i] != address(0), "zero feed");
            // A relisted id would change what existing holders' balances mean.
            require(listings[ids[i]].marketFeed == address(0), "already listed");
            listings[ids[i]] = Listing(marketFeeds[i], alwaysOnFeeds[i], names[i], symbols[i]);
            emit Listed(ids[i], names[i], symbols[i], marketFeeds[i], alwaysOnFeeds[i]);
        }
    }

    /// Sends the seller's whole payment-token balance, which is what buyers paid, to `to`.
    function withdraw(address to) external onlyOwner {
        IERC20 token = IERC20(address(paymentToken));
        uint256 amount = token.balanceOf(address(this));
        require(token.transfer(to, amount), "transfer failed");
        emit Withdrawn(to, amount);
    }

    /// Same fields as IndexSeller.Order.
    struct Order {
        uint16 company;
        bytes32 orderId;
        address buyer;
        uint256 value;
        uint256 validAfter;
        uint256 validBefore;
    }

    /// Equals IndexSeller.orderNonce, so the phone signs the same nonce for either seller.
    function orderNonce(uint16 company, bytes32 orderId) public pure returns (bytes32) {
        return keccak256(abi.encode(company, orderId));
    }

    function buy(Order calldata order, bytes calldata signature) external returns (uint256 shares) {
        // Priced before the payment is pulled, so a buy without a fresh price fails before touching the token.
        Price memory price = priceNow(order.company);
        paymentToken.receiveWithAuthorization(
            order.buyer,
            address(this),
            order.value,
            order.validAfter,
            order.validBefore,
            orderNonce(order.company, order.orderId),
            signature
        );
        // Shares (18 decimals) that value (6 decimals) buys at answer / 10^decimals dollars a share.
        shares = (order.value * 1e12 * 10**price.decimals) / uint256(price.answer);
        require(shares > 0, "zero shares");
        // A buyer with code must accept ERC-1155 (Simple7702Account does), or the buy reverts and nothing is paid.
        _mint(order.buyer, order.company, shares, "");
        emit Bought(order.buyer, order.company, order.orderId, order.value, shares);
        emit PricedAt(order.orderId, price.feed, price.answer, price.decimals, price.updatedAt);
    }

    /// The fresher of the market and 24/7 answers: over a weekend Friday's close is still within maxAge, but the 24/7 feed
    /// has moved since, and the newer price is the market's.
    function priceNow(uint16 company) private view returns (Price memory price) {
        Listing storage listing = listings[company];
        require(listing.marketFeed != address(0), "unknown company");
        price = latest(listing.marketFeed);
        if (listing.alwaysOnFeed != address(0)) {
            Price memory allDay = latest(listing.alwaysOnFeed);
            if (fresh(allDay) && (!fresh(price) || allDay.updatedAt > price.updatedAt)) price = allDay;
        }
        require(fresh(price), "no fresh price");
    }

    function latest(address feed) private view returns (Price memory) {
        (, int256 answer, , uint256 updatedAt, ) = AggregatorV3(feed).latestRoundData();
        return Price(feed, answer, AggregatorV3(feed).decimals(), updatedAt);
    }

    /// A positive answer at most maxAge old; written so a future updatedAt cannot underflow.
    function fresh(Price memory price) private view returns (bool) {
        return price.answer > 0 && price.updatedAt + maxAge >= block.timestamp;
    }
}
