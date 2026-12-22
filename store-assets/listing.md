# Chrome Web Store listing copy

## Name

译域 · 领域感知 AI 网页翻译

## Short description (132 characters max)

先研判页面语境，再用你自己的 LLM 翻译；支持双语对照、信息流口语化和评论回译。

## Detailed description

译域是一款自带模型接入的网页翻译 Chrome 扩展。它不会把整页文字直接丢给模型，而是先研判页面来源、主题领域、文章标题、源语言与文体，再用页面画像驱动翻译。

主要功能：

- 研判页面来源、领域、文体和标题，再分批翻译；
- 支持双语对照 / 仅译文，切换不重复调用模型；
- 译文保留原文的超链接，链接可直接点击；
- 跳过孤立的 UI 标签、URL 资源行和代码示例，并保护正文中的行内代码与标识符不被翻译；
- 混合语言页面中已是目标语言的描述不重复翻译；GitHub 等页面的用户名、仓库名及语言/许可证/更新时间元数据保持原文；
- 精简研判证据并在 15 分钟内复用同页画像，减少重复等待；
- 支持 Reddit 等社区信息流的按帖口语化翻译；滚动后新加载的帖子会自动增量补译；
- 支持 Discourse 论坛主题页：滚动时保留已翻译内容，并对重新显示或新加载的楼层增量补译；
- 普通网页、Discourse 分类列表页滚动后追加的列表行、卡片或段落也会自动增量补译，只翻译新增内容并复用已有画像；
- 自适应识别并补译同目标语言页面里夹杂的外语评论、引用；
- 评论输入框自动回译为页面源语言，并在发送前给出预览和确认；
- 产品名、缩写与社区用语会由研判模型做官方译名 / 社区常用译法核查，不确定时保留原文；
- 自动翻译、翻译并发、目标语言与输入/输出开关均可配置。

模型接入：

译域不绑定模型厂商，也不需要自建服务器。你可以在设置中填写任意 OpenAI 兼容的 Chat Completions Endpoint、模型名称和 API Key，也可以连接本地 Ollama 等服务。

隐私：

译域没有自有服务器、统计埋点或广告。API Key 与设置保存在 Chrome 本地；只有在你触发翻译或评论回译时，页面文本才会发送到你配置的模型端点。详见隐私政策：
https://github.com/Eanrach/yiyu-translate/blob/main/PRIVACY.md

当前支持 16 种目标语言和自定义语言。

## Category

Productivity

## Single purpose

Translate web pages and comment drafts using the OpenAI-compatible LLM endpoint configured by the user.

## Language

Chinese (Simplified)

## Website

https://github.com/Eanrach/yiyu-translate

## Privacy policy

https://github.com/Eanrach/yiyu-translate/blob/main/PRIVACY.md

## Support URL

https://github.com/Eanrach/yiyu-translate/issues

## Permission justifications

- `storage`: Save the user's endpoint, model, API key, target language and translation switches locally in Chrome.
- `http://*/*` and `https://*/*`: Inject the content script on web pages to read and render translations, and send requests to the user-configured OpenAI-compatible endpoint. The extension has no dependency on a fixed host and does not access chrome:// pages.

## Remote code

No. All JavaScript is packaged in the extension; the only network requests are data requests to the user's configured translation endpoint.

## Data handling summary

- Website content (URL, title, metadata, excerpts and text blocks to translate) is sent only to the user-configured endpoint.
- Comment drafts are user-provided content; they are processed only when the user uses the comment back-translation feature.
- Comment drafts are sent only when comment back-translation is active and the user types in a recognized editor.
- The developer does not operate a server and does not collect or sell this data.
- API key is stored locally and sent only in the Authorization header to the configured endpoint.
- User data is not sold, is not used for advertising, and is not used for creditworthiness or lending purposes.
