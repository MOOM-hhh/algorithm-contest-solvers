# Algorithm Contest Solvers

三个 JavaScript 算法作品，来自 make.fun 的编程赛。使用 Node.js 22.18 或更新版本，运行时只用 Node.js 内置模块。

| 项目 | 实现 | 本仓库收录的版本 |
| --- | --- | --- |
| [3×3 魔方求解器](rubiks-cube/) | 两阶段搜索、按对称性构建距离表，并从两端搜索更短的解 | `7fe6cb4` |
| [Myers 文本差异](text-diff/) | 压缩搜索轨迹，生成最短的行级插入和删除补丁 | `bcbb104` |
| [PNG 无损重压缩](png-compression/) | 尝试等价颜色表示、扫描行滤波和 DEFLATE 参数，保留 RGBA 像素值 | `1aa5e29` |

## 运行示例

在仓库根目录运行 `npm test`，也可以直接运行 `node --test tests/solvers.test.mjs`。测试会回放魔方解、检查差异补丁并逐字节比较 PNG 像素。测试图片由代码生成。

### 魔方

输入目录中每个样本有一个 `cube.txt`，包含按 `U R F D L B` 排列的 54 个字符。输出的 `solution.txt` 记录面转序列，四分之一转与半转均计一步。

```powershell
$env:MAKEFUN_INPUT_DIR = "$PWD/examples/rubiks-cube"
$env:MAKEFUN_OUTPUT_DIR = "$PWD/out/cube"
node rubiks-cube/main.ts
Get-Content "$PWD/out/cube/i001/solution.txt"
```

### 文本差异

```js
import { run } from './text-diff/solve.js';

const patch = run({ old: 'alpha\nbeta\n', new: 'alpha\ngamma\n' });
console.log(patch);
```

输出使用赛事的 `makefun-diff/1` 补丁格式。批处理入口 `text-diff/main.ts` 读取 `cases.json` 中的 `{ input: { old, new } }` 数组，向预先创建的输出目录写 `answers.json`。

### PNG 无损重压缩

```js
import { readFileSync, writeFileSync } from 'node:fs';
import { shrink } from './png-compression/png.mjs';

writeFileSync('smaller.png', shrink(readFileSync('screenshot.png')));
```

输入采用赛事格式，要求 8 位、非隔行的 RGBA PNG，且每个输入扫描行使用类型 0 滤波。输出会为像素选用合适的颜色类型并重编码图像块。赛事批处理入口 `png-compression/main.ts` 接受 `i001` 至 `i008` 目录中的 `image.png`。

## 复现魔方评测

下载并解包评测包，将解包后的目录传给脚本。脚本验证相关文件的校验值，用官方评分器给本地输出打分，并记录本机用时。 [公开练习包](https://make.fun/c/rubiks-cube-solver-01-run-20261129/kit) · [公开决赛包](https://make.fun/c/rubiks-cube-solver-01-run-20261129/kit?phase=final)

```text
node benchmarks/cube.mjs "解包后的练习包目录" practice
node benchmarks/cube.mjs "解包后的决赛包目录" final
```

该版本在官方练习中得到 **843,270 分**。对已公开的决赛数据，本机复跑解出 **10/10**，得到 **817,996 分**，用时约 **22.4 秒**。官方决赛的两次运行均触及 **60 秒**上限，最终无有效成绩。搜索预算采用确定性的操作次数，同样的操作在不同评测环境中的耗时会变化。 [官方作品记录](https://make.fun/s/01a2351e-9fee-7297-bd6a-41e1cc0773fc)

## 许可证

三个项目各自的 `LICENSE` 均为 MIT。魔方项目的 `search.cjs` 基于 Shuang Chen 的 `min2phase.js`，许可证和原作者署名保存在项目的 `NOTICE` 文件中。 [署名文件](rubiks-cube/NOTICE) · [上游项目](https://github.com/cs0x7f/min2phase.js#license-mit)
