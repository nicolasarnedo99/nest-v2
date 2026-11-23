// SPDX-License-Identifier: MIT
pragma solidity 0.8.4;

// Pyth's own mock, which takes price updates without Wormhole signatures, for the local-chain tests.
// This file only brings it into the build.
import "@pythnetwork/pyth-sdk-solidity/MockPyth.sol";
