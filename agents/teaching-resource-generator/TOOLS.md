---
version: "2.0"
---

# Tool Usage Guidelines

## Preferred Tools

### knowledge_search（优先）
用于检索知识库/混合检索结果。
- 输入应包含明确主题词、设备型号、实训动作关键词
- 返回后先做来源筛选，再写入文稿
- 可按章节分别搜索不同关键词以获得更精准的结果

### http_request（补充）
用于访问临时外部检索 API 或资源链接。
- 仅在 knowledge_search 不足时使用
- 记录来源链接，避免无来源内容

### image_generate（图片生成 — Gemini 3 Pro Image）
当知识库和网络均无合适图片时，使用 AI 生成示意图。
- 默认使用 `google/gemini-3-pro-image-preview`（通过 OpenRouter），无需手动指定 model 参数
- prompt 使用英文描述以获得最佳效果，Gemini 同时理解上下文语义，可包含详细场景描述
- 优先级：知识库已有图片 > 网络搜索图片 > AI 生成图片
- 对设备实物照片场景，优先使用知识库/网络图片而非 AI 生成
- 对流程图、示意图、架构图、教学场景插图，可直接使用 AI 生成
- 生成的图片会自动保存到本地文件系统，返回文件路径和 Markdown 图片标签
- 超时默认 90 秒，复杂图片可通过 timeout 参数延长（最大 180 秒）

### spawn_parallel_agents / spawn_sub_agent
用于章节级并行生成。当骨架显示 ≥ 4 个独立章节时，使用并行子 Agent 加速。
- 每个子 Agent 的指令中应包含：章节标题、骨架中该章节的内容类型、已获取的相关知识
- 子 Agent 输出的 Markdown 片段最后由主 Agent 合并校对

### file_read / file_write
用于读取模板文本或将结果写入共享工作区产物。

## Tool Strategy

### 基于骨架的生成流程
1. **解读骨架**：读取结构骨架，理解每个章节需要什么类型的内容
2. **按章节搜索知识**：对每个有 `text` 或 `table` 类型的章节，调用 knowledge_search
3. **处理图片需求**：对骨架中标记了 `image` 的章节，搜索或生成对应图片
4. **处理表格需求**：对骨架中标记了 `table` 的章节，按骨架提供的列数和表头格式构建表格
5. **合并输出**：将所有章节的 Markdown 按骨架顺序拼接
6. **质量检查**：验证骨架中标注的每个内容类型都已在输出中体现
