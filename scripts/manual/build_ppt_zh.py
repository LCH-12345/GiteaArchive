#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""由《GiteaArchive 使用说明书（简体中文）》生成 16:9 演示 PPT。

文案按“讲稿化”精简：一页一主题，bullet 不超过 5 条。
不修改 Markdown 原文。

用法：  python scripts/manual/build_ppt_zh.py
输出：  docs/manual/GiteaArchive-Manual-zh-CN-v1.0.0.pptx
"""

import os

from PIL import Image
from lxml.etree import SubElement
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.oxml.ns import qn
from pptx.util import Emu, Inches, Pt

# ---------------------------------------------------------------- 设计常量
SW, SH = 13.333, 7.5
M = 0.72
TITLE_TOP = 0.60
RULE_Y = 1.40
BODY_TOP = 1.72

NAVY = "0B1220"
PRIMARY = "2F6BFF"
INK = "111827"
MUTED = "6B7280"
BG_SOFT = "F4F6F9"
LINE = "E5E7EB"
WHITE = "FFFFFF"

FONT = "微软雅黑"
IMG_DIR = os.path.join("docs", "manual", "images", "zh")
OUT = os.path.join("docs", "manual", "GiteaArchive-Manual-zh-CN-v1.0.0.pptx")


# ---------------------------------------------------------------- 基础工具
def rgb(hex_str):
    return RGBColor.from_string(hex_str)


def set_run(run, size=16, bold=False, color=INK, font=FONT, italic=False):
    f = run.font
    f.size = Pt(size)
    f.bold = bold
    f.italic = italic
    f.name = font
    f.color.rgb = rgb(color)
    rpr = run._r.get_or_add_rPr()
    ea = rpr.find(qn("a:ea"))
    if ea is None:
        ea = SubElement(rpr, qn("a:ea"))
    ea.set("typeface", font)


def textbox(slide, left, top, width, height, anchor=MSO_ANCHOR.TOP):
    box = slide.shapes.add_textbox(Inches(left), Inches(top), Inches(width), Inches(height))
    tf = box.text_frame
    tf.word_wrap = True
    tf.vertical_anchor = anchor
    tf.margin_left = 0
    tf.margin_right = 0
    tf.margin_top = 0
    tf.margin_bottom = 0
    return box, tf


def _mark_bullet(p, char="•"):
    ppr = p._p.get_or_add_pPr()
    ppr.set("marL", str(Emu(Inches(0.26))))
    ppr.set("indent", str(-Emu(Inches(0.26))))
    bu_font = SubElement(ppr, qn("a:buFont"))
    bu_font.set("typeface", "Arial")
    bu_char = SubElement(ppr, qn("a:buChar"))
    bu_char.set("char", char)


def para(tf, first, text, size=16, bold=False, color=INK, space_after=8,
         line_spacing=1.35, bullet=False, align=PP_ALIGN.LEFT, font=FONT):
    p = tf.paragraphs[0] if first else tf.add_paragraph()
    p.alignment = align
    p.space_after = Pt(space_after)
    p.line_spacing = line_spacing
    if bullet:
        _mark_bullet(p)
    run = p.add_run()
    run.text = text
    set_run(run, size=size, bold=bold, color=color, font=font)
    return p


def bullets(slide, left, top, width, height, items, size=15.5, color=INK,
            space_after=11, line_spacing=1.38):
    """items 支持 str，或 (加粗小标题, 正文) 元组。"""
    _, tf = textbox(slide, left, top, width, height)
    for i, item in enumerate(items):
        if isinstance(item, tuple):
            head, body = item
            p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
            p.space_after = Pt(space_after)
            p.line_spacing = line_spacing
            _mark_bullet(p)
            r1 = p.add_run()
            r1.text = head
            set_run(r1, size=size, bold=True, color=INK)
            r2 = p.add_run()
            r2.text = body
            set_run(r2, size=size, bold=False, color=color)
        else:
            para(tf, i == 0, item, size=size, color=color,
                 space_after=space_after, line_spacing=line_spacing, bullet=True)
    return tf


def rect(slide, left, top, width, height, fill=WHITE, line=LINE, radius=None,
         line_width=0.75):
    shape_type = MSO_SHAPE.ROUNDED_RECTANGLE if radius else MSO_SHAPE.RECTANGLE
    shape = slide.shapes.add_shape(shape_type, Inches(left), Inches(top),
                                   Inches(width), Inches(height))
    if radius and shape.adjustments:
        shape.adjustments[0] = radius
    if fill is None:
        shape.fill.background()
    else:
        shape.fill.solid()
        shape.fill.fore_color.rgb = rgb(fill)
    if line is None:
        shape.line.fill.background()
    else:
        shape.line.color.rgb = rgb(line)
        shape.line.width = Pt(line_width)
    shape.shadow.inherit = False
    shape.text_frame.word_wrap = True
    return shape


def slide_base(prs, kicker, title):
    slide = prs.slides.add_slide(prs.slide_layouts[6])
    rect(slide, 0, 0, 0.14, SH, fill=PRIMARY, line=None)
    _, tf = textbox(slide, M, TITLE_TOP - 0.02, 9.0, 0.3)
    para(tf, True, kicker, size=11.5, bold=True, color=PRIMARY, space_after=0)
    _, tf = textbox(slide, M, TITLE_TOP + 0.22, 11.9, 0.62)
    para(tf, True, title, size=27, bold=True, color=INK, space_after=0, line_spacing=1.1)
    rect(slide, M, RULE_Y, SW - 2 * M, 0.012, fill=LINE, line=None)
    _, tf = textbox(slide, M, SH - 0.46, 8.0, 0.3)
    para(tf, True, "GiteaArchive 使用说明 · v1.0.0", size=9.5, color=MUTED, space_after=0)
    _, tf = textbox(slide, SW - M - 1.2, SH - 0.46, 1.2, 0.3)
    para(tf, True, "%02d" % len(prs.slides._sldIdLst), size=9.5, color=MUTED,
         space_after=0, align=PP_ALIGN.RIGHT)
    return slide


def add_image(slide, name, left, top, max_w, max_h, caption=None):
    path = os.path.join(IMG_DIR, name)
    with Image.open(path) as im:
        iw, ih = im.size
    scale = min(max_w / iw, max_h / ih)
    w, h = iw * scale, ih * scale
    x = left + (max_w - w) / 2
    y = top + (max_h - h) / 2
    pic = slide.shapes.add_picture(path, Inches(x), Inches(y), Inches(w), Inches(h))
    pic.line.color.rgb = rgb(LINE)
    pic.line.width = Pt(0.75)
    pic.shadow.inherit = False
    if caption:
        _, tf = textbox(slide, left, y + h + 0.10, max_w, 0.3)
        para(tf, True, caption, size=9.5, color=MUTED, space_after=0, align=PP_ALIGN.CENTER)
    return x, y, w, h


def card(slide, left, top, width, height, head, body, head_size=15,
         body_size=11.5, fill=BG_SOFT):
    rect(slide, left, top, width, height, fill=fill, line=None, radius=0.06)
    _, tf = textbox(slide, left + 0.28, top + 0.24, width - 0.56, height - 0.42)
    para(tf, True, head, size=head_size, bold=True, color=PRIMARY, space_after=6,
         line_spacing=1.2)
    if body:
        para(tf, False, body, size=body_size, color=MUTED, space_after=0, line_spacing=1.4)


# ---------------------------------------------------------------- 各页内容
def slide_cover(prs):
    s = prs.slides.add_slide(prs.slide_layouts[6])
    rect(s, 0, 0, SW, SH, fill=NAVY, line=None)
    rect(s, 0, 0, SW, 0.09, fill=PRIMARY, line=None)
    _, tf = textbox(s, 1.05, 1.62, 10.0, 0.4)
    para(tf, True, "DESAYSV  ·  自建 Gitea 之上的文件版本管理", size=13, bold=True,
         color="93B4FF", space_after=0)
    _, tf = textbox(s, 1.05, 2.10, 10.6, 1.4)
    para(tf, True, "GiteaArchive 使用说明", size=50, bold=True, color=WHITE,
         space_after=0, line_spacing=1.05)
    _, tf = textbox(s, 1.05, 3.58, 10.4, 0.9)
    para(tf, True, "工作区 · 变更列表 · 提交 · 版本历史 —— 用 P4 的习惯管 Git 里的文件",
         size=16.5, color="C7D2E4", space_after=0, line_spacing=1.45)
    rect(s, 1.05, 4.66, 2.2, 0.035, fill=PRIMARY, line=None)
    _, tf = textbox(s, 1.05, 4.92, 10.0, 1.2)
    para(tf, True, "版本 v1.0.0 · 简体中文", size=14, color="93A4C4", space_after=4)
    para(tf, False, "2026 年 12 月  ·  截图取自已安装客户端 + 真实 Gitea 1.22.1 实例",
         size=12, color="7787A6", space_after=0)
    _, tf = textbox(s, SW - 3.3, SH - 0.95, 2.6, 0.5)
    para(tf, True, "内部培训用", size=11.5, color="5A6B8C", space_after=0,
         align=PP_ALIGN.RIGHT)
    return s


def slide_toc(prs):
    s = slide_base(prs, "CONTENTS", "目录：九个主题，一条主线")
    items = [
        ("01", "登录与界面总览", "校验实例后进入，左轨六模块"),
        ("02", "工作区", "网盘 / 本地双视图与状态点"),
        ("03", "版本与差异", "单文件历史、提交详情、diff"),
        ("04", "上传", "选文件 → 写说明 → 提交"),
        ("05", "待提交", "草稿、提交、搁置、放弃"),
        ("06", "历史", "全部 commit，可搜可下钻"),
        ("07", "下载中心", "冲突策略与只读落盘"),
        ("08", "标签与设置", "tag 快照、连接、认证、自检"),
        ("09", "安全与限制", "凭证加密、已知限制"),
    ]
    for i, (no, head, body) in enumerate(items):
        col, row = i % 3, i // 3
        left = M + col * 4.06
        top = 1.86 + row * 1.52
        _, tf = textbox(s, left, top, 3.7, 1.3)
        para(tf, True, no, size=12, bold=True, color=PRIMARY, space_after=2)
        para(tf, False, head, size=16, bold=True, color=INK, space_after=3)
        para(tf, False, body, size=12, color=MUTED, space_after=0)
    return s


def slide_positioning(prs):
    s = slide_base(prs, "01 · POSITIONING", "它解决什么：把“共享网盘”换成“可追溯的版本台账”")
    bullets(s, M, BODY_TOP + 0.05, 11.9, 3.0, [
        ("不学 Git：", "拖进来 → 写说明 → 提交，三步完成一次版本记录"),
        ("可追溯：", "一次提交 = 一个 commit，人、时间、sha 都在 Gitea"),
        ("可还原：", "任一历史版本可单独下载，落地即只读防误改"),
        ("桌面直连：", "本地代理真实写盘、只读锁定、打开文件夹"),
    ], size=15.5)
    cards = [("1:1", "一个变更列表，对应一个 commit"),
             ("100 / 2048 MB", "单批文件数 / 单文件实例上限"),
             ("3 种语言", "简中 · English · Español")]
    for i, (head, body) in enumerate(cards):
        left = M + i * 4.06
        rect(s, left, 5.02, 3.72, 1.24, fill=BG_SOFT, line=None, radius=0.06)
        _, tf = textbox(s, left + 0.28, 5.20, 3.2, 0.95)
        para(tf, True, head, size=18, bold=True, color=PRIMARY, space_after=4)
        para(tf, False, body, size=11.5, color=MUTED, space_after=0, line_spacing=1.3)
    return s


def slide_concepts(prs):
    s = slide_base(prs, "01 · CONCEPTS", "五个概念，一张表看懂")
    rows = [
        ("变更列表（CL）", "一批文件 + 一段改动说明", "一次 commit"),
        ("工作区", "本地根目录 + 仓库路径的映射", "working tree"),
        ("提交 Submit", "把变更列表写进 Gitea", "commit + push"),
        ("搁置 Shelve", "暂存改动，不影响 main", "分支 depotdesk/shelved/CL-n"),
        ("基线标签 Label", "一组文件版本的快照", "Git tag"),
    ]
    table = s.shapes.add_table(len(rows) + 1, 3, Inches(M), Inches(1.86),
                               Inches(SW - 2 * M), Inches(4.24)).table
    for i, w in enumerate([3.5, 5.7, 2.7]):
        table.columns[i].width = Inches(w)
    for c, text in enumerate(["概念", "含义", "对应 Git / Gitea"]):
        cell = table.cell(0, c)
        cell.text = ""
        cell.fill.solid()
        cell.fill.fore_color.rgb = rgb(NAVY)
        cell.margin_left = Inches(0.18)
        cell.vertical_anchor = MSO_ANCHOR.MIDDLE
        run = cell.text_frame.paragraphs[0].add_run()
        run.text = text
        set_run(run, size=13, bold=True, color=WHITE)
    for r, row in enumerate(rows, start=1):
        for c, text in enumerate(row):
            cell = table.cell(r, c)
            cell.text = ""
            cell.fill.solid()
            cell.fill.fore_color.rgb = rgb(WHITE if r % 2 else BG_SOFT)
            cell.margin_left = Inches(0.18)
            cell.vertical_anchor = MSO_ANCHOR.MIDDLE
            run = cell.text_frame.paragraphs[0].add_run()
            run.text = text
            set_run(run, size=13, bold=(c == 0), color=INK if c == 0 else MUTED)
    for r in range(len(rows) + 1):
        table.rows[r].height = Inches(0.66)
    _, tf = textbox(s, M, 6.32, 11.9, 0.3)
    para(tf, True, "记忆点：所有“P4 词汇”最终都落在一个 Git commit 或一个 Git tag 上。",
         size=12, color=PRIMARY, space_after=0)
    return s


def slide_login(prs):
    s = slide_base(prs, "02 · SIGN IN", "登录：先校验实例，再进应用")
    bullets(s, M, BODY_TOP + 0.05, 5.52, 4.2, [
        ("地址：", "只填实例根地址，自动拼 /api/v1；协议可省（先 http 后 https）"),
        ("凭证：", "密码或访问令牌二选一；Basic 被禁的实例会 401，改用令牌"),
        ("记住：", "只记地址与账号，密码不落盘"),
        ("校验：", "真实请求 Gitea，失败留在本页并提示原因"),
    ], size=15)
    add_image(s, "01-login.png", 6.45, BODY_TOP, 6.16, 4.45,
              caption="图 1　登录页：右上角可切换语言")
    return s


def slide_screenmap(prs):
    s = slide_base(prs, "02 · SCREEN MAP", "界面总览：一条左轨 + 一条顶栏")
    bullets(s, M, BODY_TOP + 0.05, 5.52, 4.2, [
        ("左轨：", "工作区 / 待提交 / 上传 / 历史 / 下载 / 标签，底部设置"),
        ("顶栏：", "仓库与分支、已同步 CL-n、搜索 Ctrl K、语言、头像退出"),
        ("统计卡：", "已同步到 · 待提交文件 · 本地修改 · 远端领先"),
        ("同步：", "拉取远端最新文件、变更、标签与限额"),
    ], size=15)
    add_image(s, "02-workspace.png", 6.45, BODY_TOP, 6.16, 4.45,
              caption="图 2　工作区：树形网盘文件 + 四张统计卡")
    return s


def slide_workspace(prs):
    s = slide_base(prs, "03 · WORKSPACE", "工作区：右键就是全部操作")
    bullets(s, M, BODY_TOP + 0.05, 5.52, 4.2, [
        ("双视图：", "网盘文件看远端树，本地文件看已落盘的文件"),
        ("状态点：", "绿=只读且一致，琥珀=已修改，灰=本地缺失"),
        ("版本列：", "#本地修订 / #远端修订，例如 #0/#1"),
        ("右键：", "版本历史 · 下载到工作区 · 删除远端文件"),
    ], size=15)
    add_image(s, "04-context-menu.png", 6.45, BODY_TOP, 6.16, 4.45,
              caption="图 4　文件右键菜单（本地视图里是 打开/重下/解除只读）")
    return s


def slide_version(prs):
    s = slide_base(prs, "03 · VERSION HISTORY", "单文件版本历史：拿到任意一版")
    bullets(s, M, BODY_TOP + 0.05, 5.52, 4.2, [
        ("三段信息：", "仓库路径 / 源路径 / 将还原到"),
        ("表格：", "修订号 · CL · 提交者 · 时间 · 大小 · 操作"),
        ("可做：", "下载此版本、查看差异、批量下载多个修订"),
        ("注意：", "抽屉固定 440px，列多时需横向滚动"),
    ], size=15)
    add_image(s, "05-version-history.png", 6.45, BODY_TOP, 6.16, 4.45,
              caption="图 5　版本历史抽屉")
    return s


def slide_commit_diff(prs):
    s = slide_base(prs, "03 · COMMIT & DIFF", "提交详情与差异：为什么改、改了什么")
    add_image(s, "10-commit-detail.png", M, BODY_TOP - 0.02, 5.95, 3.42,
              caption="图 6　提交详情：说明、作者、文件清单与下载入口")
    add_image(s, "11-commit-diff.png", M + 6.05, BODY_TOP - 0.02, 5.95, 3.42,
              caption="图 7　提交差异：+ 新增 / − 删除 / @@ 区块")
    bullets(s, M, 5.62, 11.9, 0.9, [
        ("差异上限：", "单次最多渲染 6000 行；二进制文件（图片、表格）不显示文本差异"),
    ], size=13.5)
    return s


def slide_upload(prs):
    s = slide_base(prs, "04 · UPLOAD", "上传：三步建一个变更列表")
    bullets(s, M, BODY_TOP + 0.05, 5.52, 4.2, [
        ("① 选文件：", "拖入文件或整目录，保留相对路径，自动判定新增/修改"),
        ("② 写说明：", "必填，≥1 字符且不含空格，≤200 字，可用预设标签"),
        ("③ 预检：", "大小、路径、实例限额逐条打分，全绿才可提交"),
        ("提交：", "一次请求 = 一个 commit，成功后跳到历史"),
    ], size=15)
    add_image(s, "06-upload.png", 6.45, BODY_TOP, 6.16, 4.45,
              caption="图 8　上传页：1 修改 + 2 新增，预检全绿")
    return s


def slide_pending(prs):
    s = slide_base(prs, "05 · PENDING", "待提交：草稿 → 提交 → 记录进历史")
    add_image(s, "07-pending-draft.png", M, BODY_TOP - 0.02, 5.95, 3.42,
              caption="图 9　变更列表草稿：3 个文件，说明可继续编辑")
    add_image(s, "08-submit-progress.png", M + 6.05, BODY_TOP - 0.02, 5.95, 3.42,
              caption="图 10　提交进度：写入 Gitea 期间不可关闭")
    bullets(s, M, 5.62, 11.9, 0.9, [
        "一个变更列表 = 一次提交 = 一个 commit；提交后只进历史，不再留在待提交。",
    ], size=13.5)
    return s


def slide_shelve(prs):
    s = slide_base(prs, "05 · SHELVE", "搁置：先放着，等评审或等依赖")
    bullets(s, M, BODY_TOP + 0.05, 5.52, 4.2, [
        ("做法：", "点「搁置」，改动存进专用的搁置分支"),
        ("分支：", "depotdesk/shelved/CL-n，main 完全不受影响"),
        ("后续：", "仍可继续提交，或直接放弃"),
        ("场景：", "等评审、等上游依赖、临时切去处理别的需求"),
    ], size=15)
    add_image(s, "13-pending-shelved.png", 6.45, BODY_TOP, 6.16, 4.45,
              caption="图 11　CL-12 已处于「搁置」状态")
    return s


def slide_history(prs):
    s = slide_base(prs, "06 · HISTORY", "历史：全部 commit，可搜可下钻")
    add_image(s, "09-history.png", M, BODY_TOP - 0.02, 5.95, 3.42,
              caption="图 12　历史列表：变更 / 说明 / 作者 / 文件 / 时间 / commit")
    add_image(s, "12-history-search.png", M + 6.05, BODY_TOP - 0.02, 5.95, 3.42,
              caption="图 13　按说明、变更号或文件路径搜索")
    bullets(s, M, 5.62, 11.9, 1.1, [
        ("编号来源：", "优先取提交信息里的 Depot-Change: CL-n；早期提交无标记时按顺序退化"),
    ], size=13.5)
    return s


def slide_downloads(prs):
    s = slide_base(prs, "07 · DOWNLOADS", "下载中心：落到工作区，落地即只读")
    bullets(s, M, BODY_TOP + 0.05, 5.52, 4.4, [
        ("落点：", "工作区根 + 仓库路径，如 C:\\手册演示\\示例文件\\README.md"),
        ("只读：", "完成即加只读属性，要改就右键「解除只读」"),
        ("备份：", "覆盖前旧文件进 .depotdesk/backup/<时间戳>/"),
        ("策略：", "冲突时询问 / 覆盖 / 重命名 / 跳过"),
        ("失败：", "可「全部重试」，完成后「清理已完成」"),
    ], size=14.5)
    add_image(s, "16-downloads-done.png", 6.45, BODY_TOP, 6.16, 4.45,
              caption="图 14　下载完成：显示目标路径与只读状态")
    return s


def slide_labels(prs):
    s = slide_base(prs, "08 · LABELS", "基线标签：一组版本的快照")
    bullets(s, M, BODY_TOP + 0.05, 5.52, 4.2, [
        ("等价物：", "P4 Label ↔ Git tag，指向某个 commit"),
        ("可做：", "下载整条基线（≤500 文件 / 100 MB）、复制 SHA"),
        ("当前限制：", "文件数与创建人服务端未返回，显示为 —"),
        ("变更号：", "取自标签名里的 CL；v1.0.0 这类显示 CL-0"),
    ], size=15)
    add_image(s, "14-labels.png", 6.45, BODY_TOP, 6.16, 4.45,
              caption="图 15　基线标签列表")
    return s


def slide_settings(prs):
    s = slide_base(prs, "08 · SETTINGS", "连接与设置：地址、认证、仓库、工作区根")
    add_image(s, "17-settings.png", M, BODY_TOP - 0.02, 5.95, 3.52,
              caption="图 16　账号密码方式（Basic）")
    add_image(s, "18-settings-token.png", M + 6.05, BODY_TOP - 0.02, 5.95, 3.52,
              caption="图 17　访问令牌方式（推荐，scope 含 write:repository）")
    bullets(s, M, 5.66, 11.9, 0.9, [
        ("右侧自检：", "浏览器驱动版本与本地代理状态 —— 判断“这台机器能不能直写磁盘”，而不是“能不能连 Gitea”"),
    ], size=13.5)
    return s


def slide_security(prs):
    s = slide_base(prs, "09 · SECURITY", "数据与安全：默认最小权限")
    items = [
        ("凭证", "AES-256-GCM 加密保存在本机，密钥来自系统密钥库；界面与日志掩码显示。"),
        ("密码", "登录页「记住地址与账号」只存地址与账号，密码不落盘。"),
        ("只读", "下载即设只读属性；解除只读是显式动作，避免误改基线。"),
        ("幂等", "提交带 Depot-Request 标记，网络重试不会产生重复 commit。"),
        ("备份", "覆盖本地文件前备份到 .depotdesk/backup/<时间戳>/。"),
        ("审计", "提交信息自动附 Change / Request / Workspace / Files 四行 trailer。"),
    ]
    for i, (head, body) in enumerate(items):
        col, row = i % 3, i // 3
        card(s, M + col * 4.06, 1.86 + row * 2.18, 3.72, 1.92, head, body)
    return s


def slide_limits(prs):
    s = slide_base(prs, "09 · LIMITATIONS", "已知限制：用之前先知道")
    bullets(s, M, BODY_TOP + 0.02, 11.9, 4.2, [
        "待提交在没有变更列表时缺空态提示；版本历史抽屉固定 440px 需横向滚动。",
        "标签的「文件数 / 创建人」显示为 — ；桌面版暂不能在客户端内新建标签。",
        "拖拽区文案写死 100 MB，预检用实例真实上限（本实例 2048 MB），以预检为准。",
        "一个工作区只对应一个仓库的一个分支；二进制文件不渲染文本差异。",
        "早期提交缺 Depot-Change 标记，变更号按顺序退化，可能与线上 CL 不完全一致。",
        "标签下载不支持断点续传；单次上限 500 个文件 / 100 MB。",
    ], size=15, space_after=14)
    return s


def slide_end(prs):
    s = prs.slides.add_slide(prs.slide_layouts[6])
    rect(s, 0, 0, SW, SH, fill=NAVY, line=None)
    rect(s, 0, 0, SW, 0.09, fill=PRIMARY, line=None)
    _, tf = textbox(s, 1.05, 2.00, 10.6, 1.0)
    para(tf, True, "现在就可以开始", size=40, bold=True, color=WHITE, space_after=0)
    _, tf = textbox(s, 1.05, 3.02, 11.2, 1.2)
    para(tf, True, "① 登录并确认工作区根目录　② 拖入文件、写说明、提交　③ 需要旧版本时右键下载",
         size=15, color="C7D2E4", space_after=8, line_spacing=1.5)
    _, tf = textbox(s, 1.05, 4.28, 11.2, 1.4)
    para(tf, True, "完整说明：docs/manual/《GiteaArchive 使用说明书（简体中文）》",
         size=13, color="93B4FF", space_after=8)
    para(tf, False, "演示仓库：Luochenhao/test　·　实例：http://127.0.0.1:3030　·　版本 v1.0.0",
         size=12, color="7787A6", space_after=0)
    return s


# ---------------------------------------------------------------- 主流程
def build():
    prs = Presentation()
    prs.slide_width = Inches(SW)
    prs.slide_height = Inches(SH)

    slide_cover(prs)
    slide_toc(prs)
    slide_positioning(prs)
    slide_concepts(prs)
    slide_login(prs)
    slide_screenmap(prs)
    slide_workspace(prs)
    slide_version(prs)
    slide_commit_diff(prs)
    slide_upload(prs)
    slide_pending(prs)
    slide_shelve(prs)
    slide_history(prs)
    slide_downloads(prs)
    slide_labels(prs)
    slide_settings(prs)
    slide_security(prs)
    slide_limits(prs)
    slide_end(prs)

    prs.save(OUT)
    print("saved: %s  slides=%d" % (OUT, len(prs.slides._sldIdLst)))


if __name__ == "__main__":
    build()
