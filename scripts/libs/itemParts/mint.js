/**
 * @file mint.js
 * @notice ItemParts NFT minting 관련 Library (EVM + zkSync Abstract 지원)
 * @author h
 */
const hre = require("hardhat");
const { ethers } = hre;
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });

// zkSync/Abstract 전용
let ZkProvider, ZkWallet, zkUtils;
try {
    ({ Provider: ZkProvider, Wallet: ZkWallet, utils: zkUtils } = require("zksync-ethers"));
} catch (_) {
    // zksync-ethers 미설치 환경(EVM 전용)에서도 동작하도록 no-op
}

const chainId = parseInt(process.env.VERIFY_CHAIN_ID || "0", 10);
const isZk =
    chainId === 11124 || // abstract testnet
    chainId === 2741;    // abstract mainnet

/**
 * @notice Provider 및 Contract 초기화
 * @param {*} itemPartsAddress ItemParts NFT 컨트랙트 주소
 * @param {*} provider 타겟 블록체인 Provider
 * @returns itemParts Contract Object
 */
async function initializeContracts(itemPartsAddress, provider) {
    try {
        const abi = require("../../../artifacts/contracts/ItemParts.sol/ItemPartsNFT.json").abi;
        const itemParts = new ethers.Contract(itemPartsAddress, abi, provider);
        return itemParts;
    } catch (error) {
        throw new Error(`컨트랙트 초기화 실패: ${error.message}`);
    }
}

/**
 * @notice 사용자의 일일 남은 민팅량 반환
 */
async function checkMintingStatus(itemParts, walletAddress) {
    try {
        const remainingMints = await itemParts.getRemainingMintsToday(walletAddress);
        return remainingMints;
    } catch (error) {
        throw new Error(`민팅 상태 확인 실패: ${error.message}`);
    }
}

/**
 * @notice ItemParts NFT mint 실행 (EVM/zkSync 분기)
 */
async function executeMinting(itemParts, wallet) {
    try {
        // EVM과 zkSync 모두 gasLimit 전송은 가능하나,
        // zkSync는 customData.gasPerPubdata 설정을 추가로 권장
        const overrides = {};
        if (isZk && zkUtils) {
            overrides.customData = {
                gasPerPubdata: zkUtils?.DEFAULT_GAS_PER_PUBDATA_LIMIT,
                // paymasterParams: ... (있다면 추가)
            };
        } else {
            // EVM: 필요 시 gasLimit 지정
            overrides.gasLimit = 1_500_000n;
        }

        const mintTx = await itemParts.connect(wallet).mint(overrides);
        const receipt = await mintTx.wait();

        // Gas/수수료 출력 (EVM/zkSync 차이 고려)
        const gasUsed = receipt.gasUsed?.toString?.() ?? String(receipt.gasUsed || "N/A");
        let gasPriceEth = "N/A";
        try {
            // EVM의 경우 가스비 계산
            if (mintTx.gasPrice && receipt.gasUsed) {
                const totalFeeWei = mintTx.gasPrice * receipt.gasUsed;
                gasPriceEth = ethers.formatEther(totalFeeWei);
            } else if (receipt.effectiveGasPrice && receipt.gasUsed) {
                // EIP-1559
                const totalFeeWei = receipt.effectiveGasPrice * receipt.gasUsed;
                gasPriceEth = ethers.formatEther(totalFeeWei);
            }
            // zkSync는 위 값들이 없을 수 있음 → "N/A" 유지
        } catch (_) {}

        console.log(`⛽ Gas 사용량: ${gasUsed}${overrides.gasLimit ? ` / ${overrides.gasLimit}` : ""}`);
        console.log(`💰 수수료(추정): ${gasPriceEth} ETH`);

        // Minted 이벤트 파싱 (토픽 직접 파싱: 기존 로직 유지)
        const mintedTokens = [];
        for (const log of receipt.logs || []) {
            try {
                const eventSignature = "Minted(uint256,address,uint256,uint256,uint256)";
                const eventTopic = ethers.keccak256(ethers.toUtf8Bytes(eventSignature));
                if (log.topics?.[0] === eventTopic) {
                    const tokenId = ethers.getBigInt(log.topics[1]);
                    const paddedAddress = log.topics[2];
                    const owner = "0x" + paddedAddress.slice(-40);
                    mintedTokens.push({ tokenId: tokenId.toString(), owner });
                }
            } catch (error) {
                console.log("⚠️ 이벤트 파싱 실패:", error.message);
            }
        }

        return { transaction: mintTx, receipt, mintedTokens };
    } catch (error) {
        throw new Error(`민팅 실행 실패: ${error.message}`);
    }
}

/**
 * @notice 민팅된 토큰 상세정보 조회
 */
async function getMintedTokensInfo(itemParts, parts) {
    const enrichedTokens = [];
    for (const idx of parts) {
        try {
            const tokenInfo = await itemParts.tokenInfo(idx.tokenId);
            enrichedTokens.push({
                tokenId: idx.tokenId,
                owner: idx.owner,
                typeName: tokenInfo.typeName,
                partsIndex: tokenInfo.partsIndex,
                originsIndex: tokenInfo.originsIndex,
                setNumsIndex: tokenInfo.setNumsIndex,
            });
        } catch (error) {
            enrichedTokens.push({
                tokenId: idx.tokenId,
                owner: idx.owner,
                typeName: null,
                partsIndex: null,
                originsIndex: null,
                setNumsIndex: null,
                error: error.message,
            });
        }
    }
    return enrichedTokens;
}

/**
 * @notice ItemParts NFT 민팅
 * @param {*} itemPartsAddress 컨트랙트 주소
 * @param {*} customProvider (옵션)
 * @param {*} customWallet (옵션)
 * @returns minting reports
 */
async function mintItemParts(itemPartsAddress, customProvider = null, customWallet = null) {
    try {
        // Provider/Wallet 생성
        let provider, wallet;

        if (customProvider && customWallet) {
            provider = customProvider;
            wallet = customWallet;
        } else {
            const providerUrl = process.env.PROVIDER_URL || "http://localhost:8545";
            const privateKey = process.env.PRIVATE_KEY;
            if (!privateKey) throw new Error("❌ .env 파일에 PRIVATE_KEY가 설정되지 않았습니다.");

            if (isZk && ZkProvider && ZkWallet) {
                provider = new ZkProvider(providerUrl);
                wallet = new ZkWallet(privateKey, provider);
            } else {
                provider = new ethers.JsonRpcProvider(providerUrl);
                wallet = new ethers.Wallet(privateKey, provider);
            }
        }

        // 컨트랙트 초기화
        const itemParts = await initializeContracts(itemPartsAddress, provider);

        // 민팅 실행
        const { transaction: mintTx, receipt, mintedTokens } = await executeMinting(itemParts, wallet);

        // 민팅 후 상태 확인
        const remainingAfter = await checkMintingStatus(itemParts, wallet.address);

        // 민팅된 토큰 정보 보강
        const enrichedTokens = await getMintedTokensInfo(itemParts, mintedTokens);

        // 결과 포맷
        const result = {
            minter: wallet.address,
            transactionHash: mintTx.hash,
            blockNumber: receipt.blockNumber,
            mintedTokens: enrichedTokens,
            remainingMints: remainingAfter.toString(),
        };

        return result;
    } catch (error) {
        throw error;
    }
}

/**
 * @notice 민팅 결과 출력
 */
function logResult(result) {
    console.log("\n📋 Minting Reports:");
    console.log("  - minter:", result.minter);
    console.log("  - transaction-hash:", result.transactionHash);
    console.log("  - blockNumber:", result.blockNumber);
    console.log("  - 민팅 수량:", result.mintedTokens.length);
    console.log("  - 남은 민트갯수:", result.remainingMints);

    logMintedTokens(result.mintedTokens);
}

/**
 * @notice bulk 민팅된 NFT 정보 출력
 */
function logMintedTokens(parts) {
    console.log("\n🎁 민팅된 NFT 정보:");
    parts.forEach((idx, index) => {
        console.log(`  ${index + 1}. 토큰 ID: ${idx.tokenId}`);
        if (idx.owner) {
            console.log(`     소유자: ${idx.owner}`);
            console.log(`     타입: ${idx.typeName}`);
            console.log(`     부위 인덱스: ${idx.partsIndex}`);
            console.log(`     기원 인덱스: ${idx.originsIndex}`);
            console.log(`     세트 번호 인덱스: ${idx.setNumsIndex}`);
        } else {
            console.log(`     ⚠️ 토큰 정보를 가져올 수 없습니다: ${idx.error}`);
        }
        console.log("");
    });
}

module.exports = {
    mintItemParts,
    logResult,
};

// CLI 테스트용
if (require.main === module) {
    const args = process.argv.slice(2);
    if (args.length < 1) {
        console.error("❌ 사용법: node mint.js <itemParts_contract_address>");
        process.exit(1);
    }
    const itemPartsAddress = args[0];

    mintItemParts(itemPartsAddress)
        .then((result) => {
            logResult(result);
            console.log("\n🎯 민팅 스크립트 실행 완료");
            process.exit(0);
        })
        .catch((error) => {
            console.error("❌ 민팅 스크립트 실행 실패:", error);
            process.exit(1);
        });
}
