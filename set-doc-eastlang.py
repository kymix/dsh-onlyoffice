# -*- coding: utf-8 -*-
# set-doc-eastlang.py — 把 docx 的东亚语言槽（w:lang/@w:eastAsia）批量设为 zh-CN
# 现象根因：ONLYOFFICE"文档语言/文字语言"读取 eastAsia 声明；python-docx 模板或
# x2t 往返后常出现 val=zh-Hans 但 eastAsia=en-US 的错位，导致每次打开校对/语言显示英文。
# 用法: python set-doc-eastlang.py <docx路径|目录>...
# 目录会递归处理全部 .docx（跳过 ~$ 锁文件）。备份原名+.bak-eastlang。
import sys
import zipfile
import shutil
import re
from pathlib import Path

try:
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
except Exception:
    pass

TARGET = 'zh-CN'
LANG_RE = re.compile(rb'<w:lang\b([^/>]*)/>')


def patch_xml(data: bytes) -> tuple[bytes, int]:
    count = 0

    def fix(m):
        nonlocal count
        attrs = m.group(1)
        # 把任何 eastAsia="..." 置为 zh-CN；没有该属性则补上
        if b'w:eastAsia=' in attrs:
            new = re.sub(rb'w:eastAsia="[^"]*"', f'w:eastAsia="{TARGET}"'.encode(), attrs)
        else:
            new = attrs + f' w:eastAsia="{TARGET}"'.encode()
        if new != attrs:
            count += 1
        return b'<w:lang' + new + b'/>'

    out = LANG_RE.sub(fix, data)
    return out, count


def patch_file(path: Path):
    if path.name.startswith('~$'):
        return
    tmp = path.with_suffix('.tmp-eastlang')
    changed_total = 0
    with zipfile.ZipFile(path, 'r') as zin:
        names = zin.namelist()
        with zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED) as zout:
            for n in names:
                data = zin.read(n)
                if n in ('word/styles.xml', 'word/document.xml', 'word/numbering.xml') or n.startswith('word/styles'):
                    data, cnt = patch_xml(data)
                    changed_total += cnt
                zout.writestr(n, data)
    if changed_total:
        bak = path.with_suffix(path.suffix + '.bak-eastlang')
        shutil.copy2(path, bak)
        shutil.move(tmp, path)
        print(f'[OK] {path.name}: 修正 {changed_total} 处 w:lang/@eastAsia -> {TARGET} (备份 {bak.name})')
    else:
        tmp.unlink(missing_ok=True)
        print(f'[--] {path.name}: 无需修改')


def main():
    if len(sys.argv) < 2:
        print(__doc__ or '用法: python set-doc-eastlang.py <docx|目录>...')
        sys.exit(1)
    files = []
    for arg in sys.argv[1:]:
        p = Path(arg)
        if p.is_dir():
            files += [f for f in p.rglob('*.docx') if not f.name.startswith('~$')]
        elif p.suffix.lower() == '.docx':
            files.append(p)
    if not files:
        print('未找到 .docx')
        sys.exit(1)
    for f in files:
        try:
            patch_file(f)
        except Exception as e:  # 锁定/损坏文件跳过不中断
            print(f'[SKIP] {f.name}: {e}')


if __name__ == '__main__':
    main()
