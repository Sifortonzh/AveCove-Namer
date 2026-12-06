import base64
import io
import unittest
from zipfile import ZIP_DEFLATED, ZipFile

from avecove_namer.collection_sheet import preview_sheet


def upload(content, format='csv'):
    data = content.encode() if isinstance(content,str) else content
    return {'format':format,'data':base64.b64encode(data).decode()}


def example_xlsx(worksheet, shared=None):
    stream = io.BytesIO()
    with ZipFile(stream,'w',ZIP_DEFLATED) as book:
        book.writestr('xl/workbook.xml','<workbook xmlns:r="urn:test"><sheets><sheet r:id="r1"/></sheets></workbook>')
        book.writestr('xl/_rels/workbook.xml.rels','<Relationships><Relationship Id="r1" Type="urn:test/worksheet" Target="worksheets/custom.xml"/></Relationships>')
        book.writestr('xl/worksheets/custom.xml',worksheet)
        if shared is not None:
            book.writestr('xl/sharedStrings.xml',shared)
    return stream.getvalue()


class SheetTests(unittest.TestCase):
    def test_csv_quoted_bom_dedup_and_row_errors(self):
        data=preview_sheet(upload('\ufeffTMDb ID,类型,片名,年份\n123,tv,"名称,标点",2020\n123,tv,重复,2020\n123,电影,另一部,1990\nfoo,tv,,\n'))
        self.assertEqual([(item['kind'],item['title']) for item in data['members']],[('tv','名称,标点'),('movie','另一部')])
        self.assertEqual(data['duplicates'],1)
        self.assertIn('第 5 行',data['errors'][0])

    def test_250_list_and_link_without_type(self):
        data=preview_sheet(upload('TMDb 链接,片名\n'+'\n'.join(f'https://www.themoviedb.org/movie/{i},电影{i}' for i in range(1,251))))
        self.assertEqual(len(data['members']),250)
        self.assertEqual(data['errors'],[])

    def test_xlsx_first_sheet_supports_shared_inline_and_sparse_cells(self):
        sheet='''<worksheet xmlns="urn:sheet"><sheetData>
        <row r="2"><c r="A2" t="s"><v>0</v></c><c r="C2" t="inlineStr"><is><t>类型</t></is></c><c r="D2" t="s"><v>1</v></c></row>
        <row r="5"><c r="A5"><v>1399</v></c><c r="C5" t="inlineStr"><is><t>剧集</t></is></c><c r="D5" t="s"><v>2</v></c></row>
        <row r="6"><c r="A6"><f>1+2</f><v>3</v></c><c r="C6" t="inlineStr"><is><t>剧集</t></is></c></row>
        </sheetData></worksheet>'''
        contents='<sst><si><t>TMDb ID</t></si><si><t>片名</t></si><si><r><t>权力</t></r><r><t>的游戏</t></r></si></sst>'
        preview=preview_sheet(upload(example_xlsx(sheet,contents),'xlsx'))
        self.assertEqual(preview['members'][0]['title'],'权力的游戏')
        self.assertEqual(preview['members'][0]['id'],'1399')
        self.assertIn('第 6 行',preview['errors'][0])

    def test_rejects_unrecognized_archive_and_xml_with_entity_declaration(self):
        with self.assertRaises(ValueError):
            preview_sheet(upload(b'not an archive','xlsx'))
        with self.assertRaises(ValueError):
            preview_sheet(upload(example_xlsx('<!DOCTYPE worksheet><worksheet/>'),'xlsx'))
