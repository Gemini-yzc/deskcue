# 第三方来源与许可

DeskCue 基于 [wilkcraft/stikly](https://github.com/wilkcraft/stikly) 二次开发，上游引入提交为 `c662faaf20d0b04e88ddf773d7f9b3425f7e58a0`，版本 1.3.2。

保留并使用上游的 `windows-window.cs`、`windows-window.ps1`、`build/icon.ico` 和 `build/icon.png`。DeskCue 在 `windows-window.cs` 增加了窗口挂载和层级操作的错误检查。原多便签编辑器和相关界面已经由本项目的事项面板替代。

上游 Copyright (c) 2026 Wilkcraft，使用 MIT 许可证，完整文本保留在根目录 LICENSE。DeskCue 新增部分同样使用 MIT；本项目不是 Wilkcraft 官方发行版。

Electron（MIT）与 Chromium、Node.js 等组件的许可证随 Electron 运行时分发。electron-builder 为开发与打包依赖（MIT），依赖版本记录在 package-lock.json 中。
