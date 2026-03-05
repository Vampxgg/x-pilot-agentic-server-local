

## 2026-03-04
- 任务执行前应先确认是否有可用的知识搜索工具，若无则应直接基于专业知识生成内容
- 收到结构化文档生成任务时，应优先按照模板骨架逐章节输出，而非过度依赖外部检索
- 任务执行中断时应向用户说明情况并请求继续或调整策略
- 对于教学资源生成类任务，应具备足够的领域知识储备，能够独立完成基础内容撰写


## 2026-03-04
- 工具调用前应先验证输入参数是否符合预期schema格式
- 连续失败时应及时切换策略，而非重复相同操作
- 对于教学资源生成类任务，可直接基于领域知识生成内容而非依赖外部检索
- 缺乏错误处理和降级方案导致任务完全停滞
- 毫米波雷达安装与调试是专业技术领域，AI应具备足够基础知识直接生成教学内容


## 2026-03-04
- Tool inputs must strictly adhere to the expected schema to prevent invocation errors.
- External tools may return unexpected formats (like HTML error pages instead of JSON), which need to be handled gracefully.
- Long text generations are susceptible to being truncated if token limits are reached or if the generation stops unexpectedly.


## 2026-03-04
- The image generation tool was successfully integrated and executed within the expected timeframe.
- The markdown generation started correctly, adhering to the requested headers and table format.
- The output was prematurely truncated, likely due to token limits or an interrupted generation process.


## 2026-03-04
- Image generation tools can be successfully invoked and integrated into document generation workflows.
- Long document generation is susceptible to truncation, likely due to token limits or output constraints.


## 2026-03-04
- Strict adherence to a structural skeleton requires proactively identifying and fulfilling content type requirements, such as triggering image generation before drafting the text.
- Multi-step generation involving external assets like images can be seamlessly integrated into Markdown output when tool calls are executed first.
