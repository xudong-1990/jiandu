# 第三方组件许可证声明

本项目依赖以下开源组件。各组件的著作权归其原作者所有，并按各自许可证条款使用。
本项目自身代码采用 MIT 许可证（见 `LICENSE`）。

## 运行时依赖（package.json dependencies）

| 组件 | 许可证 | 主页 |
| --- | --- | --- |
| chokidar | MIT | https://github.com/paulmillr/chokidar |
| fs-extra | MIT | https://github.com/jprichardson/node-fs-extra |
| highlight.js | BSD-3-Clause | https://github.com/highlightjs/highlight.js |
| iconv-lite | MIT | https://github.com/ashtuchkin/iconv-lite |
| markdown-it | MIT | https://github.com/markdown-it/markdown-it |
| markdown-it-anchor | MIT | https://github.com/valeriangalliat/markdown-it-anchor |
| turndown | MIT | https://github.com/domchristie/turndown |

## 构建依赖（devDependencies）

| 组件 | 许可证 | 主页 |
| --- | --- | --- |
| cross-env | MIT | https://github.com/kentcdodds/cross-env |
| electron | MIT | https://www.electronjs.org/ |
| electron-builder | MIT | https://www.electron.build/ |
| sharp | Apache-2.0 | https://github.com/lovell/sharp |
| vite | MIT | https://vitejs.dev/ |

## 内置前端库（vendor/）

以下库以压缩后的单文件形式随项目分发，便于离线运行。

| 组件 | 版本/文件 | 许可证 | 主页 |
| --- | --- | --- | --- |
| MathJax | 4（`vendor/mathjax/`） | Apache-2.0 | https://www.mathjax.org/ |
| Mermaid | `vendor/mermaid/` | MIT | https://mermaid.js.org/ |

许可证全文可从各项目主页获取。若你分发本项目的二进制产物，
请确保同时保留上述组件的许可证与版权声明。
