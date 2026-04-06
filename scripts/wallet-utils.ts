import { NO_FROM } from '@aztec/aztec.js/account';
import { AztecAddress } from '@aztec/aztec.js/addresses';
import { getContractInstanceFromInstantiationParams } from '@aztec/aztec.js/contracts';
import { SponsoredFeePaymentMethod } from '@aztec/aztec.js/fee';
import { Fr } from '@aztec/aztec.js/fields';
import { GrumpkinScalar } from '@aztec/foundation/curves/grumpkin';
import { createAztecNodeClient } from '@aztec/aztec.js/node';
import type { DeployAccountOptions, Wallet } from '@aztec/aztec.js/wallet';
import { SPONSORED_FPC_SALT } from '@aztec/constants';
import { SponsoredFPCContractArtifact } from '@aztec/noir-contracts.js/SponsoredFPC';
import { EmbeddedWallet } from '@aztec/wallets/embedded';

// ============================================================================
// CLI Wallet Wrapper
// ============================================================================

export class CLIWallet {
  private wallet: EmbeddedWallet | null = null;
  private connectedAddress: AztecAddress | null = null;
  private accounts: Map<string, any> = new Map();

  constructor(wallet: EmbeddedWallet) {
    this.wallet = wallet;
  }

  private async registerAccount(accountManager: any): Promise<void> {
    if (!this.wallet) throw new Error('Wallet not initialized');
    const completeAddress = await accountManager.getCompleteAddress();
    const pxe = (this.wallet as any).pxe || this.wallet;
    if (pxe.registerRecipient) {
      await pxe.registerRecipient(completeAddress);
    }
  }

  static async initialize(nodeUrl: string) {
    const aztecNode = createAztecNodeClient(nodeUrl);

    const wallet = await EmbeddedWallet.create(aztecNode, {
      ephemeral: true,
      pxeConfig: { proverEnabled: process.env.PROVER_ENABLED === 'true' },
    });

    // Register sponsored FPC
    const sponsoredInstance = await getContractInstanceFromInstantiationParams(
      SponsoredFPCContractArtifact,
      { salt: new Fr(SPONSORED_FPC_SALT) }
    );
    await wallet.registerContract(
      sponsoredInstance,
      SponsoredFPCContractArtifact
    );

    return new CLIWallet(wallet);
  }

  async createAccountAndConnect() {
    if (!this.wallet) throw new Error('Wallet not initialized');

    const salt = Fr.random();
    const secretKey = Fr.random();
    const signingKey = GrumpkinScalar.random();

    const accountManager = await this.wallet.createSchnorrAccount(
      secretKey,
      salt,
      signingKey
    );

    // Register account BEFORE deployment
    await this.registerAccount(accountManager);

    // Deploy the account
    const deployMethod = await accountManager.getDeployMethod();
    const sponsoredInstance = await getContractInstanceFromInstantiationParams(
      SponsoredFPCContractArtifact,
      { salt: new Fr(SPONSORED_FPC_SALT) }
    );

    const deployOpts = {
      from: NO_FROM,
      fee: {
        paymentMethod: new SponsoredFeePaymentMethod(sponsoredInstance.address),
      },
      skipClassPublication: true,
      skipInstancePublication: true,
    };
    const sendDeployOpts: DeployAccountOptions<{ timeout: number }> = {
      ...deployOpts,
      wait: { timeout: 120 },
    };

    await deployMethod.simulate(deployOpts);
    await deployMethod.send(sendDeployOpts);

    // IMPORTANT: Register the complete address with PXE after deployment
    const completeAddress = await accountManager.getCompleteAddress();
    const pxe = (this.wallet as any).pxe || this.wallet;
    if (pxe.registerRecipient) {
      await pxe.registerRecipient(completeAddress);
    }

    // Add to accounts map
    const account = await accountManager.getAccount();
    this.accounts.set(accountManager.address.toString(), account);

    this.connectedAddress = accountManager.address;
    return accountManager.address;
  }

  getConnectedAccount(): AztecAddress | null {
    return this.connectedAddress;
  }

  getWallet(): Wallet {
    if (!this.wallet) throw new Error('Wallet not initialized');
    return this.wallet;
  }

  async listWalletAccounts(): Promise<AztecAddress[]> {
    if (!this.wallet) throw new Error('Wallet not initialized');
    const accounts = await this.wallet.getAccounts();
    return accounts.map((a) => a.item);
  }

  async connectWalletAccountByIndex(index: number): Promise<AztecAddress> {
    if (!this.wallet) throw new Error('Wallet not initialized');

    const accounts = await this.wallet.getAccounts();
    const acc = accounts[index];
    if (!acc) throw new Error(`Account index ${index} not found`);

    this.connectedAddress = acc.item;
    this.accounts.set(acc.item.toString(), acc.item);

    return acc.item;
  }
}
