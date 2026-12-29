import { Info } from 'lucide-react'
import { Link } from './controls'
import './technical-note.css'

export const noteTitle = 'LLM 推理服务 · KV Cache 显存估算'

export function TechnicalNote({ prefix = '' }: { prefix?: string }) {
  return (
    <article className="technical-note">
      <p className="technical-note__intro">
        对 32 层、8 个 KV heads、head_dim 128 的 BF16 模型，KV cache 约为 128 KiB/token。16K
        上下文下，每个请求约占 2 GiB，8 个并发请求约占 16 GiB。此估算不含模型权重和运行时开销。
      </p>

      <h2 tabIndex={-1} id={prefix + 'kv-layout'}>
        缓存形状
      </h2>
      <p>
        自回归解码会按层保留历史 token 的 key 和 value，供后续步骤复用。每个 token、每层分别存一组 K 和 V。GQA
        中缓存头数取决于 KV heads 的数量。
      </p>
      <pre className="technical-note__formula">
        <code>bytes/token = layers × 2 × kv_heads × head_dim × bytes_per_value</code>
      </pre>
      <p>
        其中 <code>2</code> 表示 K 与
        V。该式假设各层形状和数据类型相同，且使用完整注意力。滑动窗口、缓存量化或模型特有布局会改变实际占用。
      </p>

      <h2 tabIndex={-1} id={prefix + 'kv-sizing'}>
        容量估算
      </h2>
      <div className="technical-note__table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">参数</th>
              <th scope="col">取值</th>
              <th scope="col">说明</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">层数</th>
              <td>32</td>
              <td>每层分别缓存 K 和 V</td>
            </tr>
            <tr>
              <th scope="row">KV heads</th>
              <td>8</td>
              <td>GQA 的 K/V 头数</td>
            </tr>
            <tr>
              <th scope="row">head_dim</th>
              <td>128</td>
              <td>每个头的向量宽度</td>
            </tr>
            <tr>
              <th scope="row">缓存精度</th>
              <td>BF16（2 bytes）</td>
              <td>未量化缓存</td>
            </tr>
          </tbody>
        </table>
      </div>
      <pre className="technical-note__code">
        <code>{`32 × 2 × 8 × 128 × 2 = 131,072 bytes/token
131,072 × 16,384 = 2,147,483,648 bytes = 2 GiB/request
2 GiB × 8 requests = 16 GiB`}</code>
      </pre>
      <p>
        单请求上下文为 8K 时约需 1 GiB。上下文长度减半，可容纳的等长请求数约翻倍。实际计算时，可将各请求已缓存的
        token 数相加，再乘以每个 token 的显存占用。
      </p>

      <h2 tabIndex={-1} id={prefix + 'kv-planning'}>
        部署规划
      </h2>
      <aside className="technical-note__callout" aria-label="容量规划提示">
        <Info aria-hidden="true" size={18} strokeWidth={1.8} />
        <div>
          <strong>容量规划</strong>
          <p>
            还需为模型权重、临时工作区、CUDA graph、块分配与运行时留出显存。GQA 减少每 token 要存的 K/V
            数据。PagedAttention 以固定 token
            块管理缓存，改善变长请求的分配与共享。最终并发上限应按目标模型和服务配置实测。
          </p>
        </div>
      </aside>
      <p className="technical-note__sources">
        延伸阅读 ·{' '}
        <Link
          href="https://huggingface.co/docs/transformers/en/cache_explanation"
          target="_blank"
          rel="noreferrer"
        >
          Hugging Face KV cache
        </Link>
        {' · '}
        <Link href="https://arxiv.org/abs/2309.06180" target="_blank" rel="noreferrer">
          vLLM PagedAttention 论文
        </Link>
      </p>
    </article>
  )
}
