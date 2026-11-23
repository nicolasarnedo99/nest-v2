// SPDX-License-Identifier: MIT
pragma solidity 0.8.4;

import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/token/ERC1155/ERC1155.sol";
import "@pythnetwork/pyth-sdk-solidity/IPyth.sol";
import "@pythnetwork/pyth-sdk-solidity/PythStructs.sol";
import "./StockSeller.sol";

/// IndexSeller priced by Pyth at the moment of each buy instead of at a price the owner typed in.
///
/// Orders, nonces, signatures, ERC-1155 balances and the Bought event are IndexSeller's, so a buyer signs exactly
/// what it signs there. Whoever submits a buy passes a Pyth price update with it; the seller pays Pyth's update fee
/// from its own native balance, which the owner tops up, so the caller sends no value.
///
/// shortcut: the submitter picks the update, so within maxAge it can choose between recent prices, or between the
/// market and 24/7 feed while both are fresh; the signed order bounds what is paid, not the price. Fine for a demo
/// index; have the buyer sign a minimum share amount before this prices anything real.
contract PythIndexSeller is ERC1155, Ownable {
    IReceiveWithAuthorization public immutable paymentToken;
    IPyth public immutable pyth;
    uint256 public immutable maxAge; // seconds a Pyth price may be old at the moment of the buy

    struct Listing {
        bytes32 marketFeed; // Pyth Equity.US.X/USD, which updates 09:30-16:00 New York only; 0 = not listed
        bytes32 alwaysOnFeed; // Pyth's 24/7 feed for Ondo's tokenised X, used while the market feed is stale; 0 = none
        string name;
        string symbol;
    }

    mapping(uint16 => Listing) public listings;

    event Listed(uint16 indexed company, string name, string symbol, bytes32 marketFeed, bytes32 alwaysOnFeed);
    event Bought(address indexed buyer, uint16 indexed company, bytes32 indexed orderId, uint256 paid, uint256 shares);
    event PricedAt(bytes32 indexed orderId, bytes32 feed, int64 price, int32 expo, uint256 publishTime);

    constructor(address paymentToken_, address pyth_, uint256 maxAge_) ERC1155("") {
        paymentToken = IReceiveWithAuthorization(paymentToken_);
        pyth = IPyth(pyth_);
        maxAge = maxAge_;
    }

    /// Native token for Pyth's update fees.
    receive() external payable {}

    function list(
        uint16[] calldata ids,
        string[] calldata names,
        string[] calldata symbols,
        bytes32[] calldata marketFeeds,
        bytes32[] calldata alwaysOnFeeds
    ) external onlyOwner {
        require(
            ids.length == names.length && ids.length == symbols.length && ids.length == marketFeeds.length
                && ids.length == alwaysOnFeeds.length,
            "length mismatch"
        );
        for (uint256 i = 0; i < ids.length; i++) {
            require(marketFeeds[i] != 0, "zero feed");
            // A relisted id would change what existing holders' balances mean.
            require(listings[ids[i]].marketFeed == 0, "already listed");
            listings[ids[i]] = Listing(marketFeeds[i], alwaysOnFeeds[i], names[i], symbols[i]);
            emit Listed(ids[i], names[i], symbols[i], marketFeeds[i], alwaysOnFeeds[i]);
        }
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

    function buy(Order calldata order, bytes calldata signature, bytes[] calldata priceUpdate)
        external
        returns (uint256 shares)
    {
        // Priced before the payment is pulled, so a buy without a fresh price fails before touching the token.
        (bytes32 feed, PythStructs.Price memory price) = priceNow(order.company, priceUpdate);
        pay(order, signature);
        shares = sharesFor(order.value, price);
        // A buyer with code must accept ERC-1155 (Simple7702Account does), or the buy reverts and nothing is paid.
        _mint(order.buyer, order.company, shares, "");
        emit Bought(order.buyer, order.company, order.orderId, order.value, shares);
        emit PricedAt(order.orderId, feed, price.price, price.expo, price.publishTime);
    }

    /// IndexSeller's payment, in its own function only because buy's locals leave no stack room for the call.
    function pay(Order calldata order, bytes calldata signature) private {
        paymentToken.receiveWithAuthorization(
            order.buyer,
            address(this),
            order.value,
            order.validAfter,
            order.validBefore,
            orderNonce(order.company, order.orderId),
            signature
        );
    }

    /// Pushes the caller's update to Pyth, paying its fee, and reads back the price this buy uses.
    function priceNow(uint16 company, bytes[] calldata priceUpdate)
        private
        returns (bytes32 feed, PythStructs.Price memory price)
    {
        Listing storage listing = listings[company];
        require(listing.marketFeed != 0, "unknown company");
        uint256 fee = pyth.getUpdateFee(priceUpdate);
        require(address(this).balance >= fee, "seller cannot pay the Pyth fee");
        pyth.updatePriceFeeds{value: fee}(priceUpdate);
        (feed, price) = freshPrice(listing);
        require(price.price > 0, "price not positive");
    }

    /// The market feed if it is fresh, else the 24/7 feed if the company has one and it is fresh.
    function freshPrice(Listing storage listing) private view returns (bytes32, PythStructs.Price memory) {
        try pyth.getPriceNoOlderThan(listing.marketFeed, maxAge) returns (PythStructs.Price memory price) {
            return (listing.marketFeed, price);
        } catch {}
        if (listing.alwaysOnFeed != 0) {
            try pyth.getPriceNoOlderThan(listing.alwaysOnFeed, maxAge) returns (PythStructs.Price memory price) {
                return (listing.alwaysOnFeed, price);
            } catch {}
        }
        revert("no fresh price");
    }

    /// Shares (18 decimals) that `value` payment-token units (6 decimals) buy at price * 10^expo dollars a share.
    function sharesFor(uint256 value, PythStructs.Price memory price) private pure returns (uint256 shares) {
        uint256 units = uint256(uint64(price.price));
        shares = price.expo <= 0
            ? (value * 1e12 * 10**uint256(uint32(-price.expo))) / units
            : (value * 1e12) / (units * 10**uint256(uint32(price.expo)));
        require(shares > 0, "zero shares");
    }
}
