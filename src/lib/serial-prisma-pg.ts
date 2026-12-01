import { PrismaPg } from "@prisma/adapter-pg";

export class SerialPrismaPg extends PrismaPg {
  override async connect() {
    const adapter = await super.connect();
    const startTransaction = adapter.startTransaction.bind(adapter);

    adapter.startTransaction = async isolationLevel => {
      const transaction = await startTransaction(isolationLevel);
      let tail = Promise.resolve();

      // Prisma can fan out relation reads within one query plan. A transaction
      // owns one pg client, so wait for each operation before issuing the next.
      function enqueue<T>(operation: () => Promise<T>): Promise<T> {
        const result = tail.then(operation);
        tail = result.then(() => undefined, () => undefined);
        return result;
      }

      return {
        provider: transaction.provider,
        adapterName: transaction.adapterName,
        options: transaction.options,
        queryRaw: query => enqueue(() => transaction.queryRaw(query)),
        executeRaw: query => enqueue(() => transaction.executeRaw(query)),
        commit: () => enqueue(() => transaction.commit()),
        rollback: () => enqueue(() => transaction.rollback()),
        createSavepoint: transaction.createSavepoint &&
          (name => enqueue(() => transaction.createSavepoint!(name))),
        rollbackToSavepoint: transaction.rollbackToSavepoint &&
          (name => enqueue(() => transaction.rollbackToSavepoint!(name))),
        releaseSavepoint: transaction.releaseSavepoint &&
          (name => enqueue(() => transaction.releaseSavepoint!(name))),
      };
    };

    return adapter;
  }
}
