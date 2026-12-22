import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InkivayaHostAdapter } from '@/editor/InkivayaHostAdapter'

vi.mock('@/util/dompurify', () => ({
  EXPORT_DOMPURIFY_CONFIG: {},
  sanitize: (html: string) => html
}))

// Exact 54-line CRLF document structure matching #189 capacity manual
const MANUAL_189_CRLF = [
  '# #189 智能文档服务业务容量测试执行手册',
  '',
  '适用对象为测试执行人员。目标是在一台 2 核 6 GB 隔离测试实例，测清楚平时一批能处理多少单、月末高峰能处理多少单、单笔能做到多大、大单会让普通单多等多久。抽取使用真实引擎，导出分别记录简单 STREAM、简单 DOM、汇总 DOM。测试用例和预测档位来自合成数据。容量以实测为准。',
  '',
  '## 1. 解包和启动',
  '',
  '1. 解压本包，先看 `用例矩阵.csv` 和 `样本清单.csv`。解压其中两个基线样本 ZIP。抽取批次扩展文件在 `抽取批次/`，单份资料规格文件在 `抽取大单/`，单笔采购订单明细在 `导出单笔/`。',
  '2. 进入已分配给 #189 的隔离环境。版本、实例规格、引擎和测试额度写入 `环境记录.csv`。由环境负责人提供测试地址、租户、上传和下载入口、模板注册标识、STREAM/DOM 的实际选路及监控入口；凭据按环境的安全方式领取。没有真实测试入口时，标记相应链路阻塞并继续可执行的链路。',
  '3. 使用开发提供的适配版压测工具，先运行它随附的自检；实际提交前先做下列小样。已有操作手册随包附作接口参考。当前随包材料已核对到样本、模板和记录表，真实环境地址、引擎授权和真实链路适配版工具待环境及开发负责人交付。现场有已授权且等效的业务界面或测试客户端时，可按同一节奏执行并留证；达不到计划节奏的轮次记实际负载，补跑后才判该档。',
  '4. 采集任务日志及 CPU、RSS、JVM 堆、GC、临时盘、队列深度。轮询默认每 5 秒一次，按环境约束调整并记下实际间隔。已有业务时限、引擎额度、服务资源保护线以环境配置为准。没有业务时限时可测出容量、实际耗时及积压，业务时限是否达标记待确认。',
  '',
  '## 2. 每笔任务怎么操作',
  '',
  '### 异步抽取',
  '',
  '1. 按用例取指定 PDF 或 XLSX。逐个申请上传地址并取得 fileId，再用租约地址 PUT 上传文件。一个批次内所有文件上传完成后，用本批 fileId 调用 `POST /idp/open/extraction-task/v2/batch-create?clientId=…`。读取响应中每份文件的 `items[].id` 并逐份写入 `逐任务记录.csv`；提交接口失败或少返回 ID 的文件记未受理。',
  '2. 用 `GET /idp/open/extraction-task/v2/{taskId}?includeResult=true` 按各 ID 轮询。父任务状态为 SUCCEEDED 且能查询到 `subTasks[].result` 时，记录首次结果可查时间；终态失败记错误，查询截止时仍未结束的记录持续状态。',
  '3. 小样先串行提交基线包 A01、A02、A03 各一份，上一份结果可查后再发下一份。批量档每轮 A 取同一编号的 A01/A02/A03，B 取同一编号的 B01/B02/B03，两个账号在规定时点各提交一批。每次重新取得上传租约。大单步骤仍为一次只交一份。小样运行时观察限流、异常拆分、连续重试。',
  '',
  '### 导出',
  '',
  '1. 从 v3 基线包取相应模板；先由环境负责人注册模板并把标识填入环境记录。简单模板 `templates/simple-template-stream-dom-candidate.xlsx` 分别选择 STREAM 和 DOM，复杂模板 `templates/dom-complex-template-candidate.xlsx` 选择 DOM。每次记录实际选路日志。',
  '2. 走完整数据入口时，将 `purchase-N.json.gz` 解压为 JSON 数组提交。走 PAGE 入口时，按 `purchase-N.manifest.json` 顺序取指定分片，创建任务时将 `listDataTotalSize[parameterKey]` 填为分片个数，按顺序调用内部 `POST /v2/exportTask/uploadListData`，通知数据上传结束，再开始轮询。准确的外层参数和字节编码沿用环境联调后的适配版或测试客户端。四档 500、5,000、20,000、35,000 行对应 1、2、5、9 个分片。单笔订单档也附清单及一个分片，与复杂模板对应的汇总参数沿用环境配置。',
  '3. 记录任务 ID、受理时间、完成状态和首次成功下载时间。三条导出路径均先用 500 行小样串行走一遍，通过的路径再进入增压。若实际选路偏离用例，保留任务记录和模式证据，按目标模式复跑该档。',
  '4. 抽取以任务成功且结果可查记完成；导出以任务成功且文件可下载记完成。结果字段、单元格内容及样式校验属于样本准备阶段，容量运行逐笔记录完成状态和时间即可。',
  '',
  '## 3. 按业务场景执行',
  '',
  '### 日常一批能办多少单',
  '',
  '- 抽取 A、B 每人同时发 1 批。先测每批 3 份，再测 6 份、12 份。每个编号下每个账号有 1 PDF 和 2 XLSX，对应每批合并 1、2、4 个编号。每档连续执行三次，每次排空后再发。用例矩阵写明每轮编号。记录每个账号整批最后一份可查时间和全轮最后完成时间。',
  '- 导出三条路径各跑 500 → 5,000 → 20,000 → 35,000 行，分别为 63、625、2,500、4,375 笔订单。每模式每档串行测三次，完成且资源回到本轮基线范围再发下一次。发生首个失败或配置拒绝后停止加档。记上一个三次通过档及首个受限档。',
  '',
  '### 月末高峰一小时能办多少单',
  '',
  '- 抽取固定每轮 6 份。低档先发一轮预热，按第 0、2、…、28 分钟发 15 轮，共 90 份。低档通过且排空后，高档先发一轮预热，按第 0、1、…、29 分钟发 30 轮，共 180 份。预热独立记账。使用矩阵中的编号，计划时间到了就发下一轮，即使上轮还在处理。最高通过档另起一轮复跑，随后按该节奏做完整 60 分钟持续验证，低档共 180 份，高档共 360 份，均另计预热 6 份。额度不足时报告实测窗口。',
  '- 导出每条路径独立运行，固定 5,000 行，简单两模式横向比较时若一方未通过，统一降到双方均通过的 500 行档；复杂 DOM 按自身通过档单列。每分钟发 1、2、4、8 个报表任务，匀速间隔为 60、30、15、7.5 秒。先按 5 分钟逐档探测，边界通过档预热后跑 30 分钟，再独立复跑；发布实测小时完成量前满跑 60 分钟。另起一轮让 10 个独立用户在同一时点各交一份；记录实际用户数及最后一份下载时间。各档前后独立排空。',
  '- 历史数据可用时，取最近三个完整业务月的脱敏统计，按实际时间戳复放典型一批和真实月结最高一小时，再对照合成档。历史覆盖情况填业务结论表。真实业务阈值和合成探测档分别标注。',
  '',
  '### 单笔与混办',
  '',
  '- 单份抽取用 `抽取大单/`。PDF 使用 36、48 行订单，始终为单页；Excel 使用 200、1,000、5,000 行采购明细，始终为单工作表。每档依次跑 R01、R02、R03，按样本清单记录实测字节数、行数和完成时间。达到最高通过档只报告已验证至少达到该规格。同规格文件大小来自实际附件。若历史大单超过包内规格或是多页、多工作表，在业务结论表列补测规格。',
  '- 单笔订单导出用 `导出单笔/` 的 20、100、500 行。同一文件只有一笔订单，其明细行号从 1 起。按与业务对应的模板和实际模式分别测，每档三次。',
  '- 抽取混办先执行 30 分钟普通档，每两分钟 A、B 各一批；排空后按同节奏复跑，在第 10 分钟额外提交 1 份已单独通过的大单（同档 R04）。普通轮次使用矩阵中不同编号，普通样本组合相同。导出混办先用同一已通过的普通报表档、每分钟 1 份跑 30 分钟，排空后按同节奏复跑，在第 10 分钟另发 1 份已通过的单笔大单。分别记录对照/混办的普通单 P95、超时数、排空时间和大单的完成时间。若月末业务确实为两条链路共享资源，再按确认的实际同窗流量复放一轮并明确样本构成。',
  '',
  '## 4. 记录、通过和停发',
  '',
  '1. 每档用独立 Run ID。逐任务表每份文件或每个报表一行，记录发出、受理、首次结果可用、终态、耗时、实际模式、错误和证据。分钟表分别记预热、正式观测和排空。',
  '2. **整批耗时**从本批计划执行中实际首次发出到最后一份完成。**持续完成量**统计正式窗口内首次完成的本轮任务，单列预热和停发后首次完成量。**P95**用已完成任务耗时升序后第 ⌈0.95×完成数⌉ 项；同时列完成样本数、失败和超时。已受理量等于已完成加终态失败加截止时未结束，超时另列。',
  '3. 容量档三次均完成并满足已配置的保护线才通过。持续档达到计划受理速率、没有失败、在途与等待没有持续上涨、资源在保护线以内，且符合已有业务时限，才记对应条件通过。时限未给时记技术实测结果和实际耗时，业务时限结论待核。记录首个受限档和实际原因。',
  '4. 出现配额限流、异常拆分、连续重试、资源保护告警、额度用尽或连续三个观察分钟积压上涨且完成率持续低于受理率时，停发并标记时刻和原因。继续查询已受理任务至排空或环境约定截止。有环境停止规则时按环境规则执行。归档逐任务记录、分钟记录、监控曲线、失败响应和选路证据。',
  '5. 填 `业务结论.csv`，用「每人一批能交多少份、每小时实际办多少、单笔最大验证规格、多久办完、需要从哪一档拆批」交付。建议拆批点基于最高重复通过档和首个受限档，写明模式、模板及业务时限。完整一小时结果只取满 60 分钟的实测。同场地同版本复跑才可直接比较。',
  '',
  '测试执行人提交原始记录和业务结论表；开发工程师复核接口版本、任务终态、实际导出模式和真实链路工具；架构师复核实例及资源证据；项目经理汇总四类业务容量。编制以现行业务容量版与 DOM 样本验收版为依据。新增规格是合成探测值，真实业务覆盖和办结能力等待实测。',
  ''
].join('\r\n')

describe('PR-F1: Default-collapsed 54-line CRLF document virtual scroll & outline sync', () => {
  let container: HTMLDivElement

  beforeEach(() => {
    container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    document.body.appendChild(container)
  })

  afterEach(() => {
    container.remove()
    document.body.replaceChildren()
  })

  it('keeps total=54 last section collapsible with hiddenRanges [{start:46,end:54}] across scroll-to-bottom', () => {
    const adapter = new InkivayaHostAdapter()
    adapter.mount(container, MANUAL_189_CRLF, { viewportHeight: 720 })

    const internal = adapter as unknown as {
      editor: { getBlockCount: () => number }
      cachedHiddenRanges: Array<{ start: number; end: number }>
    }
    expect(internal.editor.getBlockCount()).toBe(54)

    const toc = adapter.getTOC()
    const section4 = toc.find((entry) => entry.content.includes('4. 记录、通过和停发'))
    expect(section4).toBeTruthy()
    expect(section4!.blockIndex).toBe(45)

    // Collapse last section at scrollTop = 0
    adapter.setHeadingCollapsed(section4!.slug, true)
    const stateAtTop = adapter.getHeadingCollapseState()
    const sec4State = stateAtTop.find((s) => s.key === section4!.slug)
    expect(sec4State?.collapsible).toBe(true)
    expect(sec4State?.collapsed).toBe(true)
    expect(internal.cachedHiddenRanges).toContainEqual({ start: 46, end: 54 })

    // Scroll to bottom: last section must remain collapsed and child blocks unmounted
    container.scrollTop = 4000
    container.dispatchEvent(new Event('scroll'))
    const stateAtBottom = adapter.getHeadingCollapseState()
    const sec4After = stateAtBottom.find((s) => s.key === section4!.slug)
    expect(sec4After?.collapsible).toBe(true)
    expect(sec4After?.collapsed).toBe(true)
    expect(container.querySelector('[data-block-index="47"]')).toBeNull()

    adapter.destroy()
  })

  it('sets folded block heights to 0 in BlockIndexTree and brings section 3 & 4 into viewport when scrolling to section 2', () => {
    const adapter = new InkivayaHostAdapter()
    adapter.mount(container, MANUAL_189_CRLF, { viewportHeight: 720 })

    const toc = adapter.getTOC()
    const asyncExtract = toc.find((e) => e.content === '异步抽取')!
    const exportSec = toc.find((e) => e.content === '导出')!
    const sec2 = toc.find((e) => e.content.includes('2. 每笔任务怎么操作'))!
    const sec3 = toc.find((e) => e.content.includes('3. 按业务场景执行'))!
    const sec4 = toc.find((e) => e.content.includes('4. 记录、通过和停发'))!

    adapter.setHeadingCollapsed(asyncExtract.slug, true)
    adapter.setHeadingCollapsed(exportSec.slug, true)
    adapter.setHeadingCollapsed(sec3.slug, true)
    adapter.setHeadingCollapsed(sec4.slug, true)

    const internal = adapter as unknown as {
      editor: {
        _activeTab: {
          scanner: {
            index: {
              getBlockHeight: (i: number) => number
              getBlockOffsetY: (i: number) => number
            }
          }
        }
      }
    }
    const idx = internal.editor._activeTab.scanner.index

    // Folded body blocks must have height === 0
    expect(idx.getBlockHeight(14)).toBe(0) // inside 异步抽取
    expect(idx.getBlockHeight(20)).toBe(0) // inside 导出
    expect(idx.getBlockHeight(27)).toBe(0) // inside 3.
    expect(idx.getBlockHeight(46)).toBe(0) // inside 4.

    // Scroll to section 2: section 3 and section 4 headings must immediately mount in viewport
    const sec2Y = idx.getBlockOffsetY(sec2.blockIndex)
    container.scrollTop = sec2Y
    container.dispatchEvent(new Event('scroll'))
    expect(container.querySelector(`[data-block-index="${sec3.blockIndex}"]`)).not.toBeNull()
    expect(container.querySelector(`[data-block-index="${sec4.blockIndex}"]`)).not.toBeNull()

    // Collapsed body blocks must NOT be mounted in DOM
    expect(container.querySelector('[data-block-index="14"]')).toBeNull()
    expect(container.querySelector('[data-block-index="20"]')).toBeNull()
    expect(container.querySelector('[data-block-index="27"]')).toBeNull()
    expect(container.querySelector('[data-block-index="46"]')).toBeNull()

    adapter.destroy()
  })
})
