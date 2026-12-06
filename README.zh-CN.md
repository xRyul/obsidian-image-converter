# Image Converter for ObsidianMD

[English](README.md) | 简体中文

让 Obsidian 里的图片管理稍微方便一点。

https://github.com/xRyul/obsidian-image-converter/assets/47340038/63a0646b-29ec-4055-abfc-55d31e07b2f7

## 功能

支持的图片格式：WEBP、JPG、PNG、HEIC、TIF

- 🖼️ **转换**：把拖入或粘贴的图片自动转换成 WEBP、JPG 或 PNG
- 🗜️ **压缩**：通过指定 1-100 之间的质量值来减小文件体积
- 📏 **调整尺寸**（破坏性与非破坏性）
	- 自动读取图片尺寸并应用到图片链接，例如把宽度写入 `|width`，或指定任意自定义尺寸。
	- 拖拽图片边缘即可调整尺寸，也可以用滚轮（例如 **CMD+滚轮**）</br>
      <img src="https://github.com/xRyul/obsidian-image-converter/assets/47340038/5724c6e9-19d4-4eaf-a559-1168f6557a14" width="740px"></br>
	- 调整**原图**尺寸（宽度、高度、最长边、最短边、适应、填充）
- 对齐（左、右、居中）并让文字环绕图片，链接里不需要任何自定义语法：</br>
  <img src="https://github.com/user-attachments/assets/2224d5d3-7563-4e53-a412-cfbb975e01f5" width="740px"></br>
- **图片批注**与**标注工具**。直接在 Obsidian 里在图片上绘制、书写、涂鸦、批注、标注。</br>
  <img src="https://github.com/user-attachments/assets/71b8d71d-2608-441a-91cd-b7003b84d23a" width="740px"><img src="https://github.com/user-attachments/assets/a5f74860-a473-4163-b616-f2a11a6cbc4f" width="740px"></br>
  <img src="https://github.com/user-attachments/assets/828c1128-719a-45ef-a5fd-cad2c7222e71" width="740px"><img src="https://github.com/user-attachments/assets/7b1500a9-297b-4320-ba5a-9f446c6b3a4c" width="740px"></br>
  <img src="https://github.com/user-attachments/assets/24ab0e1a-0095-4936-84f5-61eaabd391f8" width="740px"><img src="https://github.com/user-attachments/assets/ea312b9d-dbcf-4963-85ba-c9824c9a2153" width="740px"></br>
- ✂️ **裁剪、旋转、翻转图片**</br>
  <img src="https://github.com/user-attachments/assets/a4ead276-ac4e-4523-8567-fa064bdf7119" width="740px"><<img src="https://github.com/user-attachments/assets/6ff7c138-90fe-456d-b968-c5fb45d27bbf" width="740px"></br>
- ◱ **透视校正（去斜）**——把以倾斜角度拍摄的幻灯片、文稿和白板拉正：标出四个角，梯形就会被还原成矩形。</br>

- 📁 **自定义文件管理与重命名**：
	- **重命名**：用变量（例如 `{notename}`、`{imagename}`）自动重命名图片 [支持的变量列表](<docs/Variables Reference Guide.md>)
	- **输出**：用变量把图片整理到自定义的输出文件夹 [支持的变量列表](<docs/Variables Reference Guide.md>)
- 🌍 **纯 JavaScript 实现**，完全**离线**工作。不需要外部 API，也没有二进制依赖（例如 ImageMagick、Cloudinary、FFmpeg、sharp 等），因而轻量、便携且安全。

## 其他

- 🔄 **批量处理**：转换、压缩、调整单篇笔记或整个库中的所有图片。
- 🔗 **与其他 Markdown 编辑器的兼容性**：图片可以用 **Markdown 链接**，其他链接仍可用 **Wiki 链接**。
- 🖱️**自定义右键菜单**：
	- 复制到剪贴板</br>
	  <img src="https://github.com/xRyul/obsidian-image-converter/assets/47340038/2034a444-cd49-4ce0-af98-745694ba4986" width="740px"></br>
	- 复制为 Base64 编码图片
	- **调整**刚点击的那张**原图**的尺寸</br>
	  <img src="https://github.com/xRyul/obsidian-image-converter/assets/47340038/3367b41c-63fa-4a1c-a616-8561e467eef7" width="740px"></br>
	- **从库中删除图片**——删除图片及其链接

## 📚 文档

- 设置项概览
- 基本用法示例
- [批注工具](<docs/Annotation tool.md>)
- 裁剪工具
- [支持的变量列表及用例](<docs/Variables Reference Guide.md>)
- [如何在不损失画质的前提下压缩图片——图片格式、质量与文件体积的实证分析](<docs/How to compress images without quality loss - empirical analysis of image format vs image quality vs file size.md>)
- 可选的 PNG 优化（pngquant）：见 docs/pngquant.md

## 如何安装

1. 从最新发布页下载 `main.js`、`styles.css`、`manifest.json` 三个文件。
2. 在 `VaultFolder/.obsidian/plugins/` 下新建名为 `obsidian-image-converter` 的文件夹。如果 plugins 文件夹不存在，请手动创建。
3. 把下载的文件移入 `/obsidian-image-converter` 文件夹。
4. 在 ObsidianMD 中启用该插件。

## 🐛 问题与支持

发现 bug 或需要帮助？[提交 issue](https://github.com/xRyul/obsidian-image-converter/issues)

如果你觉得这个插件有用，你的支持能让项目维持下去并继续成长：

[![Ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/xryul)

## 📜 许可

MIT 许可——见 [LICENSE](LICENSE)

## 🙏 致谢

- 最初灵感来自 [musug 的插件](https://github.com/musug/obsidian-paste-png-to-jpeg)
- [FabricJS](https://fabricjs.com/) 提供批注能力
