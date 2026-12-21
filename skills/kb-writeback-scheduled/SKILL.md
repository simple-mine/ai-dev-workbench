---
name: kb-writeback-scheduled
description: kb 基线欠账定时收拢轮（运行态保底）。当定时任务触发，或用户要求「跑一轮 kb 收拢 / 按清单回写 / 收拢基线欠账」时使用。aidp 出清单（check 归因 + writeback --json 三档分层），本 skill 按清单驱动取证回写；无开发会话上下文，靠 commit message 全文 + docs req/bug 登记反推意图。
---

# kb-writeback-scheduled：按清单的基线收拢轮

定位：开发会话内顺手回写（kb-writeback）是**推荐形式**；本 skill 是推荐未被遵循时的**运行态保底**。两路天然分流——会话内还掉的漂移经基线推进后不会出现在本清单，无重复劳动。

## 收拢协议（按序执行）

1. **取清单**：
   - `aidp check --path "<工作区根>"`——输出自带提交归因（"漂移来自 N 个提交：sha 日期 主题"）；无漂移 → 直接结束；
   - `aidp writeback --path "<根>" --json`——拿回写计划：`commits` 提交分组（新→旧，即归因主题）、`tiers` 三档（`referenced` 引用命中 / `heuristic` 启发式目录 / `other` 候选新知识）、`uncommitted` 未提交计数（只处理已提交区间）。
2. **逐提交组取证（按漂移年龄新→旧，越新上下文越可恢复）**。意图证据三源：
   - `git log -1 --format=%B <sha>`（message 全文，含动机时直接用）；
   - `git show <sha>`（diff + 涉及文件）；
   - `docs/` 的 req/bug 分区登记（变更动机有据可查）+ 测试代码（反推约束）。
3. **三档分层处理**：
   - `referenced`（必核）：每个文件引用命中的 kb 条目逐条核对——过时事实更新、缺失补写，保持原结构与 frontmatter；`curated: true` 或人工文档只提示不重写；
   - `heuristic`（必扫）：逐个判断是否值得建条目（新公共方法 → 区域 common 登记；新接线 → apis/ 新契约；新组件 → 组件文档 + 总账）；
   - `other`（至少过一眼）：多数确属无需沉淀——判定"无需沉淀"就留给第 6 步自动登记豁免，**不要**强行写文档凑数。
4. **语义自查（防清单遗漏）**：对 `heuristic`/`other` 里的变更文件，按其**业务语义名**（类名/函数名/表名，去扩展名）再 `git grep -l -F -- "<语义名>" -- kb docs AGENTS.md` 一遍——路径没被引用但功能名被引用的漏网情况在这里捞回，捞回的按 `referenced` 深度处理。
5. **写单元产出**：把取证结论写成单元 JSON（事实数组：components/commonMethods/wirings/pages/standards/domains/flows，id 与 evidence 对齐既有条目；格式见 `aidp writeback --path "<根>" --dry-run` 工作单提示），落 `.aidp/units/`。没有事实级更新的主题组可以不产出（该组留给豁免登记）。
6. **合并收口（只推进本轮真实覆盖的提交）**：
   ```
   aidp writeback --merge --path "<根>" --advance-to "<repo>=<本轮最后覆盖的 sha>,..."
   ```
   - `--advance-to` 只指向**已取证回写完**的提交；未覆盖组不推进 → 自动留在下一轮清单（漏项不会白名单化）；
   - merge 输出「豁免登记 N」= 本轮判"无需沉淀"的文件（记入 `kb/.exemptions.json`，回溯检测用）；
   - merge 输出「**漏判 N 条**」= 上一轮豁免的文件现被 kb 引用（当时判错了）——**必须补核**这些文件的知识覆盖并更新对应文档，本轮才算完成。
7. **自检**：`aidp check --path "<根>"`——剩余漂移应恰好等于未覆盖组；漏判清单应为空（或已补核）。

## 红线

- `aidp refresh` 任何情况下都不允许用来消基线漂移（护栏会拦，不要绕）；
- 不推进到未取证的提交：`--advance-to` 指错会吞掉漂移（产品只校验区间，取证诚实是执行者的责任）；
- 定时轮没有"与代码同 commit"（代码早已提交），kb/docs 侧变更独立 commit，push 留人审；
- 事实更新必须依据代码现状（读过再写），不臆造；反推不出意图的组，宁可留到下一轮也不要猜着写。

## 定时挂载

在**业务工作区**会话里挂每日定时任务，提示词一句话即可：

> 按 kb-writeback-scheduled skill 对本工作区跑一轮基线收拢（aidp check 确认无漂移就直接结束）。

频率依据：回写必然滞后于代码，滞后窗口就是 kb 对在读会话的误导窗口——每日优于每周。
