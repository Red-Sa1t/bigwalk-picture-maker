# Big Walk Walkling 模型与合成套件（同人）

在 Big Walk（House House）的游戏截图里摆放小蚂蚁角色、出图的工具，用来做 PV 和同人创作。角色是用 three.js 基本体程序化搭出来的参数化模型，在网页里框出位置、选动作，模型会自动站进画面。

*An unofficial fan toolkit: a procedural three.js model of the walkling from Big Walk (House House), and a web page that places posed walklings into game screenshots and renders the shots.*

![五个角色](renders/_cast.jpg)

## 快速开始

需要 Node.js 20.19 以上（或 22.12 以上）。

```bash
cd model
npm install
npm run dev
```

- 模型查看页：http://localhost:3330 ，用来看造型、试姿势、导出 PNG / GLB
- 合成页：http://localhost:3330/compose.html ，在截图上摆角色、出图

用法、动作、道具、背景调色和代码接口都写在 [model/README.md](model/README.md)。

## 目录

| 路径 | 内容 |
| --- | --- |
| `model/src/` | 模型（`walkling.ts`）、道具（`props.ts`）、场景格式（`scene.ts`）、合成页（`compose.ts`）、背景调色（`grade.ts`） |
| `model/scenes/` | 合成页自动保存的场景文件，一张截图一个 JSON |
| `model/compare/` | 建模时和官方宣传图并排的比例对照图 |
| `resources/images/` | 当背景用的游戏截图，放进这里的图会出现在合成页的「打开 / 新建」列表里 |
| `renders/` | 合成页保存的成图，以及角色、道具、背景调色的对照图 |

## 一起创作

- **只用五个角色。** 角色菜单里只有五个固定配色（见 model/README 的「角色」一节），新场景请不要加别的配色。
- **场景是普通的 JSON 文件**，合成页改动后会自动保存，提交 `model/scenes/` 里的文件就能分享摆好的画面。两个人同时改同一个场景容易冲突，最好一人一个场景。
- **新截图**放进 `resources/images/`，**成图**由合成页存进 `renders/`（按 S）。
- 改代码后先跑一遍类型检查：`npm run typecheck`（在 `model/` 里）。
- 游戏里的设定以官方为准：所有道具都是双手拿；红色大球是灯泡，纯红色葫芦挂在背架上。细节见 model/README 的「道具」一节。

## 版权与许可

本项目是非官方的同人作品，和 House House 没有关联，也没有得到其认可。Big Walk 这款游戏、游戏名和小蚂蚁的角色设计都归 House House 所有。

- **代码和本仓库原创的文件**（`model/` 下的源代码、页面、场景文件和文档）按 [MIT 许可证](LICENSE) 开源。
- **以下内容不在 MIT 许可证范围内**，版权归各自的权利人：
  - `resources/images/` 里的游戏截图，以及 `renders/` 里以这些截图为背景合成的图
  - `model/compare/` 里截取自官方宣传图的部分
  - 角色设计本身。模型按官方造型重建，使用时请遵守 House House 对同人创作的要求

如果你是权利人，对仓库里的内容有疑问，请开一个 issue 联系我们。
