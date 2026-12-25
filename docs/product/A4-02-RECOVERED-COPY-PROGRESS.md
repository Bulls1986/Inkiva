# A4-02 · 同路径冲突恢复副本

- `preserves three distinct dirty drafts from three windows with one original path` — Red 只返回首份 Markdown，断言预期三份。
- `refuses the original destination and leaves the recovery copy unlinked` — Red 预期写入次数为 0，实际对原路径调用了 1 次。

登记工作树为 #492，分支为 `fix/a4-02-recovery-copy`。Red 执行基线为 `937e06fb`，提交基线前进到 `5ad37121`。界面按产品签收原型 #487 实现。

恢复合并按原路径聚合同一文档的缓存。首份未保存稿继承原路径，其余内容不同的稿件保留为独立副本。各窗口的标签标识独立分配，恢复时重新映射冲突标识和通知归属。副本元数据与内容一同持久化。关闭 Hot Exit 时，已打开副本成功持久化后才从恢复中心移出待处理项。

副本使用现有另存和保存失败流程。主进程只接受新目标路径，成功写入后才回传绑定结果。普通草稿及 Hot Exit 草稿目录沿用原流程。

## Green

- 桌面 Vitest 定向回归 10 组、68 项通过，覆盖三个持久化窗口、二次恢复、同名标签标识、取消另存、写入失败和成功绑定。
- 改动文件 `eslint --quiet`、`pnpm typecheck` 和 `pnpm -C packages/desktop build:app --outDir out/a402-build` 均通过。
- 类型检查及编译使用工作树本地依赖链接，依赖声明与锁文件无改动。

Electron 真窗口交互和产品独立验收待执行。
