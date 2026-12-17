// 在线运行的占用登记。同一工作目录、同一账号同一时间只能有一个在线任务，不同账号在不同目录可以同时跑。
// 占用本机回环端口，进程结束自动释放，Windows、macOS、Linux 通用。只管本机，拦不住另一台机器。
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:net';

// shortcut: 端口由名称散列到 1 万个号，极少数情况下不相干的名称或其他程序会撞号，只会误拦不会漏拦。频繁误拦时改用锁文件
export const lockPort = (name: string) =>
  20000 + createHash('sha256').update(name.trim().toLowerCase()).digest().readUInt32BE(0) % 10000;

export async function lockRun(accounts: string[]): Promise<() => void> {
  if (!accounts.length || accounts.some(a => !a.trim())) throw Error('缺少账号，无法登记占用');
  const ports = new Map([[lockPort('cwd/' + process.cwd()), '当前工作目录']]);
  for (const account of accounts) ports.set(lockPort('account/' + account.trim()), '测试账号');
  const held: Server[] = [];
  const release = () => held.forEach(s => s.close());
  try {
    for (const [port, what] of ports) {
      const server = createServer(socket => socket.destroy());
      await new Promise<void>((resolve, reject) => {
        server.on('error', () => reject(Error(what + '正在被另一个任务使用或无法加锁，禁止并行')));
        server.listen({ host: '127.0.0.1', port, exclusive: true }, resolve);
      });
      held.push(server);
    }
  } catch (err) {
    release();
    throw err;
  }
  return release;
}
