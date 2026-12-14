# 音游 MIDI 作曲与排谱工作流（rhythm-game-midi-workflow）

一套面向独立游戏与节奏游戏的 **AI 音乐制作与精准踩点排谱工作流 Skill**，附带 2 个零依赖 Node.js 实用脚本。

来源于节奏游戏 **《哥布林打工记》**（TapTap 可搜试玩）实战开发总结。

![四步闭环总览](preview/workflow_4steps.jpg)

## 解决什么问题？

- **大模型「听不见」音频**：直接丢 WAV/MP3 或波形图给 AI 排音游谱面，既烧 Token 又容易偏拍。
- **纯音频生成模型（如 Suno）难控拍**：容易变速（BPM 飘移）、开头带淡入空白、段落不可精确指定。

本工作流用 **标准多轨 MIDI** 作为「配乐」和「谱面」的共同源头：

1. **AI 代码写 MIDI + 段落表**：锁死固定 BPM、第 1 拍零延迟进场、底鼓每拍稳打、4/8 小节整段加过门和吊镲路标。
2. **MuseScore（免费开源）导出真实乐器 WAV / 分轨**：用免费 Muse Sounds 真实乐器库立刻摆脱电子塑料 MIDI 音色。
3. **代码后处理 + 首拍校准**：可按分轨混音、加老留声机或按小节故障效果（保持鼓轨纹丝不动），再用脚本量第一拍并裁掉多余静音。
4. **MIDI 转纯文本拍点表喂回 AI 精准排谱**：把同一个 `.mid` 转成几 KB 文本，AI 闭眼踩准每一拍，极省 Token。

![MIDI 转纯文本精准排谱](preview/midi_to_chart.jpg)

---

## 内置零依赖脚本（Node.js 18+，无需 `npm install`）

### 1. `scripts/midi_dump.mjs` — 把任意 `.mid` 转成紧凑纯文本拍点表

```bash
# 查看全部轨道、BPM、拍号、总小节数
node scripts/midi_dump.mjs track.mid

# 按轨道关键字过滤（例如只看鼓轨）
node scripts/midi_dump.mjs track.mid drum

# 查看指定小节范围并带音高
node scripts/midi_dump.mjs track.mid bassoon --pitch --bars=1-16

# 输出 JSON 供程序消费
node scripts/midi_dump.mjs track.mid --json
```

### 2. `scripts/wav_first_beat.mjs` — 测 WAV 第一拍毫秒数、防削顶并一键裁齐

```bash
# 测量第一拍起音时间、时长与峰值 dBFS
node scripts/wav_first_beat.mjs song.wav

# 一键裁掉开头多余静音，让第一拍严格对齐到 0.000s
node scripts/wav_first_beat.mjs song.wav --trim-to=aligned.wav

# 菜单循环曲：校验或按精准整小节长度裁切
node scripts/wav_first_beat.mjs bgm.wav --bpm=120 --loop-bars=16 --trim-to=bgm_loop.wav
```

---

## 怎么作为 Agent Skill 安装（Cindy / Claude Code / Codex）

1. 从 [Releases](https://github.com/tan9l/rhythm-game-midi-workflow/releases) 下载 `rhythm-game-midi-workflow.zip`（或直接 `git clone` 本仓库）。
2. 解压放到本机 skills 目录（保持文件夹名 `rhythm-game-midi-workflow`）：
   - 通用路径：`~/.agents/skills/rhythm-game-midi-workflow`
   - Cindy 用户也可直接导入 `.zip` 包。
3. 重开对话后，直接说「按音游 MIDI 作曲与排谱流程帮我写一首 XX 风格的关卡曲」或「把这首 MIDI 转文字帮我排谱面」即可。

---

## 目录结构

```text
rhythm-game-midi-workflow/
├── SKILL.md                       # 四步闭环、5 条对拍硬底线、迭代规矩
├── scripts/
│   ├── midi_dump.mjs              # 零依赖 MIDI → 纯文本拍点表工具
│   └── wav_first_beat.mjs         # 零依赖 WAV 第一拍测量、防削顶与对齐工具
├── references/
│   ├── midi_authoring.md          # 标准 Type-1 MIDI 编码要点、GM 乐器与鼓键位表、段落表模板
│   └── chart_mapping.md           # 拍点表 → 音游谱面映射、难度梯度与偏移验收
├── agents/
│   └── openai.yaml                # Skill UI 展示元数据
└── preview/                       # 流程图预览
```
