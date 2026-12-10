// Wind 偶尔对单个品种回「未获取到有效行情数据」，隔几秒再取通常就有。失败时多试两次，还不行才放弃、沿用上次的数据。
export const RETRY_WAITS = [3_000, 8_000];
// 额度用完、密钥或参数不对，重试也没用，直接放弃
const HOPELESS = /QUOTA_ERROR|AUTH_ERROR|PARAM|ROUTE_ERROR/;

export async function withRetry(task, { waits = RETRY_WAITS, sleep = (ms) => new Promise((done) => setTimeout(done, ms)), onRetry = () => {} } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await task();
    } catch (error) {
      if (attempt >= waits.length || HOPELESS.test(`${error?.code || ""} ${error?.message || ""}`)) throw error;
      onRetry(error, attempt + 1);
      await sleep(waits[attempt]);
    }
  }
}
