# 智卡比指数 · GPU-IQ Index

**大模型智卡比指数榜**（GPU-IQ Index · Score per 10k B300e）交互式榜单网站。

- **在线地址**：https://gpuiq.tianfu.wang/
- **核心公式**：`GPU-IQ = 厂商最强模型 AA Intelligence Index v5.0.2 显示分 ÷ 可用等效 NVIDIA B300 卡数（万张）`
- **技术架构**：零外部依赖纯静态站点（HTML / CSS / SVG / Vanilla JS），无第三方字体或海外 CDN 依赖，海内外直连秒开。

## 数据来源（截至 2026-12-16 实测）

- **能力评分**：[Artificial Analysis Intelligence Index v5.0.2](https://artificialanalysis.ai/leaderboards/models)
- **算力估算**：Center for Technology & Statecraft（CTS）2026 年 12 月报告 [《A US-China Net Assessment in AI Compute》](https://techstatecraft.org/compute/) 对 2026 年底各家可用等效 NVIDIA B300（B300e）的中位数估算

## 功能特性

- **AA 风格柱状图**：一键切换「智卡比 / AA 综合评分 / 等效 B300 卡数」，支持按全部、中国、美国及开源权重筛选。
- **AA 风格 Models Leaderboard**：双层分组表头、厂商色条、实时搜索、列排序、点击行展开指标拆解并一键载入沙盒。
- **前沿散点图**：对数算力 × AA 能力分帕累托前沿，悬停联动十字准星与精确分提示。
- **「假设上榜」互动沙盒**：内置场景推演与自定义实验室滑块，实时联动所有图表与总榜。
- **浏览器语言自适应**：默认按浏览器语言自动切换简体中文与 English，支持手动切换与一键恢复跟随浏览器。

## 本地预览

```bash
python3 -m http.server 8788 --bind 127.0.0.1
```

访问 `http://127.0.0.1:8788/`。
