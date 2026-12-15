# 影之刃零战绩助手

[打开 B 站 Toy](https://www.bilibili.com/toy/pbz-record/index.html) · [视频教程](https://www.bilibili.com/video/BV1qTxC6mEug/) · [使用说明](使用说明.txt)

Windows 助手只读解析《影之刃零》的本地存档，按周目展示 Boss 战绩。想把战绩发到评论区时，可以用默认浏览器关联 B 站，在 Toy 里生成带昵称和头像的战绩图。

本仓库保存 Windows **1.1.21** 和配套 Toy 的源码。项目以归档和方便社区接手为主，欢迎 Fork。后续游戏版本、平台接口和线上服务的可用性没有保证。

## 能看到什么

- 每个 Boss 的挑战难度、尝试次数、击败次数和最佳用时。尝试次数和累计身陨分别统计。
- 默认打开当前周目，可切换查看已保留的其他周目。装备快照跟随对应击败记录。
- 查看当前装备、本地成就和游戏时长。支持单个 Boss、自选多个 Boss 或全部战绩海报。

**需要记录当时的装备或分地区的黑衣人战绩时，请在进入战斗前启动助手。** 游戏存档提供汇总数据，助手根据连续保存的变化补充部分细节。错过战斗过程时，旧记录可能没有装备或分区信息。保存间隔内换装也可能影响快照。黑衣人总计和地区记录有重叠，不能相加。

## 运行和验证

在仓库根目录使用 Node.js 22。JavaScript 测试无需安装 npm 依赖。

```sh
npm run check
```

测试包括模拟存档解析、进度切换、装备、浏览器连接、云同步和海报。可选的真实存档测试依赖指定进度的私人样本，默认跳过。测试数据和真实存档请分开保管。

在 Windows 上编译桌面助手，详见 [Windows 构建说明](windows/README.md)。只看本地战绩无需登录。Steam 版是主要验证环境，Epic、WeGame 的游戏目录识别和实际存档兼容性需分别验证。

本地预览 Toy 需要 Python 3。运行以下命令后访问 [本机预览](http://127.0.0.1:8767/)。

```sh
npm run serve
```

本机预览没有 B 站身份和云存档。若想直接看模拟账号、周目和海报，运行以下脚本，打开终端输出的本机地址。自动检查覆盖手机、平板、桌面和不同容器模式。

```sh
python3 tests/verification/serve-poster-page.py
```

## 代码入口

| 目录 | 用途 |
| --- | --- |
| [windows/lib](windows/lib) | 存档发现、PBZS 解码、战绩提取、周目历史、龙柱和装备记录 |
| [windows/gui](windows/gui) | C# WinForms、Node 后台、本机连接页和打包脚本 |
| [dist](dist) | Toy 的 HTML、CSS 和原生 JavaScript 源文件，可直接作为静态目录使用 |
| [tests](tests) 与 [windows/tests](windows/tests) | 自动测试、模拟数据和浏览器验证 |
| [tools/artwork.py](tools/artwork.py) | 开源版文字图标和背景的生成脚本 |

## 数据与部署

助手在本地解析游戏存档，写入自己的数据目录，默认位于 `%LOCALAPPDATA%\SteamToyWorkbench\data`。关联后，默认浏览器通过本机连接页将战绩摘要传给 Toy，再由 Toy SDK 写入本人云存档。程序不上传原始存档。自动同步需要助手、连接页和战绩页保持打开。

提交 Issue 时请隐藏账号信息和个人路径，勿附上存档、战绩缓存或包含连接凭据的本机网址。

桌面助手默认打开现有 Toy。自行发布新的 Toy 时，需要同步调整 [连接页地址](windows/gui/browser-connect/connect.js)、[Toy 地址校验](dist/browser-channel.js)、教程和相应测试。请保留来源校验。本仓库不包含平台账号、发布凭据或云端数据。

## 素材与许可

开源版保留应用图标和图鉴映射，用文字徽章和山景替换了游戏原画。两端所需的图片已生成并提交，正常构建无需额外下载素材。重建方式见 [素材说明](windows/README.md#重建显示素材)。

项目原创代码采用 [MIT 许可证](LICENSE)。PBZS 解析和解压所用的 SaveSmith、oozextract 保留各自的[来源和许可声明](windows/vendor/THIRD_PARTY.md)。装备名称与 ID 参考[公开图鉴](https://app.gamersky.com/tools/game-wiki/wiki/16)及存档字段。游戏名称、角色及第三方品牌归各自权利人所有。本项目由玩家独立开发。
