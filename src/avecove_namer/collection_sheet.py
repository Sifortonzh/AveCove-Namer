"""Parse bounded CSV/Excel collection imports without executing workbook content."""
import base64
import binascii
import csv
import io
import re
import unicodedata
from xml.etree import ElementTree as ET
from zipfile import BadZipFile, ZipFile

from .shelf_types import ID

MAX_SHEET_BYTES = 44 * 1024
MAX_MEMBERS = 300
MAX_XML = 512 * 1024
NAMES = {
    'id': {'tmdbid', 'tmdb', 'tmdb编号', 'tmdb链接', 'tmdburl', 'themoviedb'},
    'kind': {'kind', 'type', 'media', 'mediatype', '类型', '作品类型'},
    'title': {'title', 'name', '片名', '名称', '标题', '作品名'},
    'year': {'year', '年份', '上映年份', '播出年份'},
}
KINDS = {'tv':'tv', '剧集':'tv', '电视剧':'tv', 'series':'tv', 'movie':'movie', 'film':'movie', '电影':'movie'}
TMDB_LINK = re.compile(r'https?://(?:www\.)?themoviedb\.org/(tv|movie)/([1-9][0-9]{0,8})(?:[-/?#][^\s]*)?')


def read_xml(book, name):
    info = book.getinfo(name)
    if info.file_size > MAX_XML:
        raise ValueError('Excel 工作表内容过大')
    with book.open(info) as stream:
        data = stream.read(MAX_XML + 1)
    value = data.decode('utf-8-sig')
    if len(data) > MAX_XML or re.search(r'<!\s*(?:DOCTYPE|ENTITY)', value, re.I):
        raise ValueError('Excel 工作表格式不受支持')
    return ET.fromstring(value)


def xlsx_rows(data):
    with ZipFile(io.BytesIO(data)) as book:
        sheet = read_xml(book, 'xl/workbook.xml').find('./{*}sheets/{*}sheet')
        if sheet is None:
            raise ValueError('Excel 没有工作表')
        sheet_id = next((v for k,v in sheet.attrib.items() if k.endswith('}id')), None)
        rels = read_xml(book, 'xl/_rels/workbook.xml.rels')
        target = next((r.get('Target','') for r in rels if sheet_id and r.get('Id')==sheet_id
                       and r.get('Type','').endswith('/worksheet')
                       and r.get('TargetMode')!='External'), '')
        path = target.lstrip('/') if target.startswith('/') else 'xl/'+target
        if not re.fullmatch(r'xl/worksheets/[\w-]+\.xml',path):
            raise ValueError('Excel 第一张工作表无法读取')
        shared = []
        if 'xl/sharedStrings.xml' in book.namelist():
            shared = [''.join(t.text or '' for t in v.iterfind('.//{*}t'))
                      for v in read_xml(book, 'xl/sharedStrings.xml').findall('{*}si')]
        for index,row in enumerate(read_xml(book, path).findall('./{*}sheetData/{*}row'),1):
            values = [''] * 64
            for cell in row.findall('{*}c'):
                ref = re.fullmatch(r'([A-Z]{1,3})[0-9]+',cell.get('r',''))
                if not ref or cell.find('{*}f') is not None:
                    continue
                pos = 0
                for letter in ref[1]:
                    pos = pos * 26 + ord(letter) - 64
                if pos > len(values):
                    continue
                kind, value = cell.get('t'), cell.findtext('{*}v') or ''
                if kind == 's':
                    value = shared[int(value)] if re.fullmatch(r'\d{1,6}',value) and int(value)<len(shared) else ''
                elif kind == 'inlineStr':
                    value = ''.join(node.text or '' for node in cell.iterfind('./{*}is//{*}t'))
                values[pos-1] = value
            yield row.get('r',str(index)) if re.fullmatch(r'\d{1,7}',row.get('r','')) else index, values


def preview_sheet(payload):
    encoded = payload.get('data')
    if not isinstance(encoded,str) or len(encoded)>((MAX_SHEET_BYTES+2)//3)*4:
        raise ValueError('表格文件须在 44 KB 以内，较大的 Excel 可另存为 CSV')
    try:
        data = base64.b64decode(encoded,validate=True)
    except (ValueError,binascii.Error):
        raise ValueError('表格数据无效') from None
    if not 0 < len(data) <= MAX_SHEET_BYTES:
        raise ValueError('表格为空或超过 44 KB')
    kind = payload.get('format')
    try:
        if kind == 'csv':
            content = data.decode('utf-8-sig')
            header = content.lstrip().splitlines()[0] if content.strip() else ''
            delimiter = '\t' if '\t' in header else (';' if ';' in header and ',' not in header else ',')
            rows = enumerate(csv.reader(io.StringIO(content), delimiter=delimiter, strict=True),1)
        elif kind == 'xlsx':
            rows = xlsx_rows(data)
        else:
            raise ValueError('仅支持 UTF-8 CSV 或 .xlsx')
        return normalize_rows(rows)
    except (BadZipFile, KeyError, RuntimeError, OSError, NotImplementedError, ET.ParseError, UnicodeError, csv.Error):
        raise ValueError('无法读取表格，请检查格式，或另存为 UTF-8 CSV') from None


def normalize_rows(rows):
    columns = {}
    ready = False
    members, errors, seen = [], [], set()
    duplicates = count = 0
    for line,values in rows:
        if not any(str(v).strip() for v in values):
            continue
        if not ready:
            for i, value in enumerate(values):
                key = re.sub(r'[\s_-]+','',unicodedata.normalize('NFKC',value).casefold())
                for field,names in NAMES.items():
                    if key in names:
                        if field in columns:
                            raise ValueError('发现重复的列名，请保留一列')
                        columns[field] = i
            if 'id' not in columns:
                raise ValueError('表头须含 TMDb ID；数字编号另需「类型」列')
            ready = True
            continue
        count += 1
        if count > MAX_MEMBERS:
            raise ValueError('每次最多导入 300 行作品')
        def get(field):
            i = columns.get(field,len(values))
            return str(values[i]).strip() if i < len(values) else ''
        ident, raw_kind, year = get('id'), get('kind'), get('year')
        kind = KINDS.get(raw_kind.casefold(),'')
        if m := TMDB_LINK.fullmatch(ident):
            if not raw_kind or kind == m[1]:
                kind, ident = m[1], m[2]
        if not ID.fullmatch(ident) or not kind or (year and not re.fullmatch(r'(?:18|19|20|21)\d\d',year)):
            errors.append(f'第 {line} 行：检查 TMDb ID、类型或年份')
            continue
        key = (kind,ident)
        if key in seen:
            duplicates += 1
            continue
        seen.add(key)
        members.append({'id':ident,'kind':kind,'title':get('title')[:240] or 'TMDb '+ident,'year':year,'date':''})
    if not ready or not count:
        raise ValueError('表格没有作品行')
    return {'members':members,'errors':errors,'duplicates':duplicates}
