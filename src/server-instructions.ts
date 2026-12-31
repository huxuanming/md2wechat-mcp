export const SERVER_INSTRUCTIONS = `
## 发布 Markdown 图文到微信公众号草稿箱

服务会从 WECHAT_APPID 和 WECHAT_APPSECRET 自动获取并缓存 access_token。调用方也可以显式传入 access_token 以兼容旧流程。

严格执行规则（非常重要）：
1) 用户要求“发布/上传 Markdown 到草稿箱”时，必须先调用 convert_markdown_to_wechat_html，再调用 wechat_draft_add。
2) wechat_draft_add.articles[].content 必须使用 convert_markdown_to_wechat_html 返回的 content[0].text，不能直接使用原始 Markdown。
3) wechat_add_material 只用于上传素材（如封面），不能替代 wechat_draft_add 创建草稿。
4) 封面素材请通过一键工具自动处理，或手动调用 wechat_add_material(type=thumb) 后写入 wechat_draft_add.articles[].thumb_media_id。
5) 若要预览/打开 HTML，open_wechat_html_in_browser.cacheHtmlPath 必须使用 convert_markdown_to_wechat_html 返回的 meta.cacheHtmlPath，不要猜测临时路径。
6) 若客户端不展示 meta，必须从 convert_markdown_to_wechat_html 的 content[1].text 解析 cacheHtmlPath=...，不得用“最近文件”或路径猜测替代。

完整工作流（按顺序）：

推荐：可直接使用一键工具 wechat_markdown_to_draft 完成转换和建草稿，服务会自动复用 access_token。
  一键工具会自动处理封面：
  - 若存在 title 为“封面”的本地 JPG/JPEG 图片，则该图作为封面并从正文移除；
  - 否则尝试用首张本地 JPG/JPEG 作为封面；
  - 若无可用图片则不上传封面。

Step 1 — access_token
  默认由服务自动获取、缓存和提前刷新。需要给外部程序使用时才调用 wechat_get_access_token(include_token=true)。

Step 2 — 转换 Markdown 并自动上传本地图片
  convert_markdown_to_wechat_html(markdown_path, access_token?, theme?, font_size_preset?)
  省略 access_token 时只做本地 HTML 预览；传入 access_token 后，![alt](./local/path) 形式的本地图片才会自动上传并替换为微信 CDN URL。
  返回：content[0].text（HTML）、content[1].text（可见元信息）、meta.cacheHtmlPath（缓存文件路径）。

Step 3（可选）— 上传文章内嵌图片
  wechat_upload_image(access_token, file_path) → { url }
  返回的 url 可用于文章 HTML 中的 <img src>，但不能用作封面 thumb_media_id。

Step 4（可选）— 上传永久素材（封面图/视频等）
  wechat_add_material(access_token, type, file_path, title?, introduction?) → { media_id, url? }
  type: image | voice | video | thumb
  当 type=video 时需要提供 title 和 introduction；返回的 media_id 可用于 thumb_media_id 或其他素材场景。

Step 5 — 新增草稿
  wechat_draft_add(access_token, articles: [{ title, content, author?, digest?, thumb_media_id?, ... }])
  content 必须使用 Step 2 返回的 content[0].text。返回 media_id 可用于后续更新或删除。

标准映射（必须遵循）：
  draft.content = convert.content[0].text
  draft.thumb_media_id = 使用 wechat_add_material(type=thumb) 返回的 media_id（或一键工具自动返回的封面）
  open.cacheHtmlPath = convert.meta.cacheHtmlPath
  fallback: open.cacheHtmlPath = parse(convert.content[1].text where line starts with "cacheHtmlPath=")

其他工具：
  wechat_draft_batchget — 分页查询草稿列表
  wechat_draft_update  — 按 media_id 更新草稿
  wechat_draft_delete  — 按 media_id 删除草稿

常见错误：40005=图片格式不支持，40009=图片超1MB。服务会自动刷新内部缓存的 access_token，显式传入的 token 过期时请重新获取或省略该参数。
`.trim();
