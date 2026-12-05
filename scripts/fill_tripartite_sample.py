# -*- coding: utf-8 -*-
"""
把《三方协议_四川版》填成一份"埋了坑"的样例，用于演示视频 / T5.1 评测集 / 答辩现场。

做法：不打印、不贴图，直接往空白格里写真实文本对象（等价于 WPS「插入 → 文本框」后另存 PDF），
所以文字层完整保留，pdf.js 能逐字提取，风险结论的 quote 可以反查到字符区间。
演示用的身份和联系信息均使用脱敏占位值。

用法：python scripts/fill_tripartite_sample.py
出入：samples/三方协议_四川版.pdf → samples/三方协议_四川版_已填.pdf
改内容：只改下面 CLAUSES 和各 put() 的文案即可，坐标不用动。
"""
import pymupdf

SRC = "samples/三方协议_四川版.pdf"
OUT = "samples/三方协议_四川版_已填.pdf"
FONT_FILE = "C:/Windows/Fonts/simsun.ttc"
FONT_NAME = "song"
REAL = pymupdf.Font(fontfile=FONT_FILE)

EMPLOYER = "四川某某科技有限公司"
EMPLOYER_CONTACT = "李四"
STUDENT = "张三"
STUDENT_NUMBER = "000001"
SCHOOL = "某某职业技术学院"
ADDRESS = "成都市某某区某某路 1 号"
POSTAL_CODE = "610000"
LANDLINE = "028-00000000"

doc = pymupdf.open(SRC)


def put(page, x, baseline, text, size, max_w=None, min_size=6.0, color=(0, 0, 0)):
    """放一段文字，超宽自动缩字号；返回实际使用字号。"""
    s = size
    if max_w:
        while s > min_size and REAL.text_length(text, s) > max_w:
            s -= 0.2
    page.insert_text((x, baseline), text, fontname=FONT_NAME, fontsize=s, color=color)
    return s


def clear_template_fields(page, bounds):
    """移除模板预填的文字，保留表格边框和下划线。"""
    for bound in bounds:
        page.add_redact_annot(bound, fill=False, cross_out=False)
    page.apply_redactions(images=0, graphics=0)


# ---------------- 第 1 页 封面 ----------------
p1 = doc[0]
clear_template_fields(p1, [(278.3, 442, 423, 447), (254.55, 595, 298.4, 599)])
p1.insert_font(fontname=FONT_NAME, fontfile=FONT_FILE)
put(p1, 228, 258.3, EMPLOYER, 16.5, max_w=246)
put(p1, 228, 320.6, STUDENT, 16.5, max_w=246)
put(p1, 228, 382.8, STUDENT_NUMBER, 16.5, max_w=246)
put(p1, 278.35, 446.5, SCHOOL, 18, max_w=144)
put(p1, 228, 507.3, "计算机应用技术", 16.5, max_w=246)
put(p1, 254.5, 597.65, STUDENT_NUMBER, 14, color=(1, 0, 0))

# ---------------- 第 2 页 基本信息表 ----------------
# 每个值都压在它那一行标签的基线上（下面这些 y 是从原 PDF 里量出来的标签 origin_y，
# 不是"行底减 9"估的）。差 2~6pt 肉眼就能看出来上下不齐，尤其单位名称那行有 38pt 高。
p2 = doc[1]
clear_template_fields(p2, [
    (192.5, 725, 480, 728),
    (220.2, 740, 494, 743),
    (257, 755, 284, 757),
    (417.9, 755, 469, 757),
])
p2.insert_font(fontname=FONT_NAME, fontfile=FONT_FILE)
put(p2, 190, 242.35, EMPLOYER, 10, max_w=336)
put(p2, 190, 338.8, "已脱敏", 8.6, max_w=122)
put(p2, 357, 338.8, ADDRESS, 8.6, max_w=170)
put(p2, 190, 372.35, EMPLOYER_CONTACT, 9.5, max_w=66)
put(p2, 318, 372.35, LANDLINE, 8.8, max_w=74)
put(p2, 455, 372.35, "hr@example.invalid", 7.8, max_w=68)
put(p2, 190, 402.35, EMPLOYER, 9.5, max_w=336)
put(p2, 190, 433.75, ADDRESS, 9.5, max_w=336)
put(p2, 190, 467.45, "某某市人才服务中心", 9.5, max_w=336)
put(p2, 190, 499.65, ADDRESS, 9.5, max_w=336)
put(p2, 190, 528.35, LANDLINE, 9.2, max_w=200)
put(p2, 455, 528.35, POSTAL_CODE, 9.2, max_w=74)
put(p2, 176, 557.5, "不承诺解决，户口迁回原籍（某某市某某区）", 9.2, max_w=350)

# 乙方
put(p2, 190, 586.65, STUDENT, 9.8, max_w=66)
put(p2, 318, 586.65, "男", 9.8, max_w=74)
put(p2, 455, 586.65, "共青团员", 9.2, max_w=74)
put(p2, 190, 615.8, "汉族", 9.8, max_w=66)
put(p2, 318, 615.8, "专科", 9.8, max_w=74)
put(p2, 455, 615.8, "三年", 9.8, max_w=74)
put(p2, 318, 644.95, "2000.01", 9.2, max_w=74)
put(p2, 455, 644.95, "2027.06", 9.2, max_w=74)
put(p2, 190, 674.8, "13800138000", 9.2, max_w=200)
put(p2, 455, 674.8, "student@example.invalid", 7.6, max_w=74)
put(p2, 190, 704.7, ADDRESS, 9.2, max_w=200)
put(p2, 455, 704.7, POSTAL_CODE, 9.2, max_w=74)

put(p2, 192.55, 726.8, f"{SCHOOL}就业工作部门", 10.44, max_w=336)
put(p2, 220.25, 741.45, ADDRESS, 10.44, max_w=300)
put(p2, 257.1, 756.35, POSTAL_CODE, 10.44, max_w=42)
put(p2, 418, 756.35, LANDLINE, 10.44, max_w=80)

# 单位性质：勾选「其他企业」。方框字形实测占 x 194.2~201.9、y 289.4~297.1（300dpi 点阵量出），
# 笔迹必须落在这个范围内，否则勾会跑到框外。
p2.draw_line((195.4, 294.4), (197.4, 296.2), color=(0, 0, 0), width=1.0)
p2.draw_line((197.4, 296.2), (201.3, 290.6), color=(0, 0, 0), width=1.0)

# ---------------- 第 4 页 备注框：真正的“坑” ----------------
p4 = doc[3]
p4.insert_font(fontname=FONT_NAME, fontfile=FONT_FILE)
CLAUSES = [
    "1、服务期：乙方自报到之日起，须在甲方连续服务满五年。",
    "2、违约金：乙方违反服务期约定或提前解除本协议的，应向甲方支付违约金伍万元整（¥50,000.00）。",
    "3、试用期：乙方试用期为六个月，试用期满经甲方考核合格后转为正式员工。",
    "4、协议解除：本协议关于单方解除的约定仅约束乙方；甲方因经营需要，可提前三十日书面通知乙方解除本协议，无需承担违约责任。",
    "5、报到时间：乙方具体报到时间由甲方另行通知，乙方应在收到通知后七日内到岗。",
    "6、户口：甲方不承诺解决乙方在工作单位所在地的落户问题，乙方户口迁回原籍。",
]

x0, y = 86, 104
width = 434
line_h = 17.4
size = 10.2


def tokenize(s):
    """把连续的半角字符（数字/字母/金额符号）当成不可断开的整体，避免金额被拆行。"""
    out, buf = [], ""
    for ch in s:
        if ch in "¥￥" or (ch.isascii() and (ch.isalnum() or ch in "$.,@/-")):
            buf += ch
        else:
            if buf:
                out.append(buf)
                buf = ""
            out.append(ch)
    if buf:
        out.append(buf)
    return out


for c in CLAUSES:
    lines, cur = [], ""
    for tk in tokenize(c):
        if cur and REAL.text_length(cur + tk, size) > width:
            lines.append(cur)
            cur = tk
        else:
            cur += tk
    lines.append(cur)
    # 行尾禁则：开引号/左括号不留行尾
    for i in range(len(lines) - 1):
        while lines[i] and lines[i][-1] in "（《“【":
            moved = lines[i][-1]
            lines[i] = lines[i][:-1]
            lines[i + 1] = moved + lines[i + 1]
    for ln in lines:
        put(p4, x0, y, ln, size)
        y += line_h
    y += 4.6

# 签字区
put(p4, 205, 493.65, "同意录用。", 9.4, max_w=88)
put(p4, 415, 493.65, "已阅知并同意上述条款。", 8.8, max_w=114)
put(p4, 146, 638.8, EMPLOYER_CONTACT, 9.6, max_w=140)
put(p4, 344, 638.8, STUDENT, 9.6, max_w=150)
put(p4, 388, 681.6, "510101200001010000", 8.2, max_w=138)


def put_right(page, right_x, baseline, text, size):
    """右对齐写入，让数字贴住后面的「年/月/日」。"""
    w = REAL.text_length(text, size)
    put(page, right_x - w, baseline, text, size)


put_right(p4, 173.55, 720.05, "2026", 9.4)
put_right(p4, 215.55, 720.05, "12", 9.4)
put_right(p4, 257.65, 720.05, "2", 9.4)
put_right(p4, 432.95, 720.05, "2026", 9.4)
put_right(p4, 474.95, 720.05, "12", 9.4)
put_right(p4, 516.95, 720.05, "2", 9.4)

doc.subset_fonts()
doc.save(OUT, garbage=4, deflate=True)
print("saved", OUT)

chk = pymupdf.open(OUT)
print("pages", chk.page_count)
for i, pg in enumerate(chk):
    t = pg.get_text()
    print("--- p%d chars %d" % (i + 1, len(t)))
