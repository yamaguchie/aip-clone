// npm run dev の前に、対象ポートを掴んでいる古いプロセスを終了する
import { execSync } from 'node:child_process'

const PORTS = [3000, 4000]
const run = (cmd) => execSync(cmd, { stdio: ['ignore', 'pipe', 'ignore'] }).toString()

for (const port of PORTS) {
  try {
    if (process.platform === 'win32') {
      const lines = run('netstat -ano -p tcp').split('\n')
      const pids = new Set(
        lines
          .map((l) => l.trim().split(/\s+/))
          .filter((p) => p[0] === 'TCP' && p[1]?.endsWith(':' + port) && p[3] === 'LISTENING')
          .map((p) => p[4])
          .filter((pid) => pid && pid !== '0' && Number(pid) !== process.pid)
      )
      for (const pid of pids) {
        execSync(`taskkill /F /PID ${pid}`, { stdio: 'ignore' })
        console.log(`[free-ports] ポート ${port} のプロセス (PID ${pid}) を終了しました`)
      }
    } else {
      const pids = run(`lsof -ti tcp:${port} -s tcp:LISTEN`).split('\n').filter(Boolean)
      for (const pid of pids) {
        if (Number(pid) === process.pid) continue
        execSync(`kill -9 ${pid}`, { stdio: 'ignore' })
        console.log(`[free-ports] ポート ${port} のプロセス (PID ${pid}) を終了しました`)
      }
    }
  } catch { /* ポート未使用なら何もしない */ }
}
