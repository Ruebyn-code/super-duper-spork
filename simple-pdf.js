// A tiny dependency-free PDF writer for plain text documents (transfer receipts). A4 pages, the built-in Helvetica
// fonts with WinAnsi encoding, left/right aligned text and thin rules. Characters outside Latin-1 print as '?'.
// Deterministic: the same input always gives the same bytes (no dates or random IDs inside the file).
const PAGE={width:595.28,height:841.89,margin:48};
// Approximate Helvetica advance widths (per 1000 em) for right alignment; unknown characters use 556.
const WIDTHS={' ':278,'!':278,'"':355,'#':556,'$':556,'%':889,'&':667,"'":191,'(':333,')':333,'*':389,'+':584,',':278,'-':333,'.':278,'/':278,':':278,';':278,'<':584,'=':584,'>':584,'?':556,'@':1015,'[':278,']':278,'_':556,'|':260,'–':556,'—':1000,'·':278,'×':584};
for(const c of '0123456789')WIDTHS[c]=556;
for(const [c,w] of Object.entries({A:667,B:667,C:722,D:722,E:667,F:611,G:778,H:722,I:278,J:500,K:667,L:556,M:833,N:722,O:778,P:667,Q:778,R:722,S:667,T:611,U:722,V:667,W:944,X:667,Y:667,Z:611,a:556,b:556,c:500,d:556,e:556,f:278,g:556,h:556,i:222,j:222,k:500,l:222,m:833,n:556,o:556,p:556,q:556,r:333,s:500,t:278,u:556,v:500,w:722,x:500,y:500,z:500}))WIDTHS[c]=w;
const width=(text,size,bold)=>[...String(text)].reduce((sum,c)=>sum+(WIDTHS[c]??556),0)*size/1000*(bold?1.06:1);
// WinAnsi: keep printable Latin-1, map a few common punctuation marks, replace everything else.
const WINANSI={'–':0x96,'—':0x97,'‘':0x91,'’':0x92,'“':0x93,'”':0x94,'•':0x95,'…':0x85,'€':0x80};
function encode(text){let out='';for(const c of String(text).normalize('NFC')){const code=WINANSI[c]??c.codePointAt(0);const byte=code>=0x20&&code<=0x7e||code>=0xa0&&code<=0xff||Object.values(WINANSI).includes(code)?code:0x3f;const ch=String.fromCharCode(byte);out+=ch==='('||ch===')'||ch==='\\'?'\\'+ch:byte>0x7e?'\\'+byte.toString(8).padStart(3,'0'):ch;}return out;}
// Cut text so it fits `max` points wide, ending with an ellipsis when shortened.
function fit(text,size,bold,max){text=String(text??'');if(width(text,size,bold)<=max)return text;let cut=text;while(cut.length&&width(cut+'…',size,bold)>max)cut=cut.slice(0,-1);return cut+'…';}
// Split text into lines no wider than `max`.
function wrap(text,size,bold,max){const lines=[];for(const paragraph of String(text??'').split(/\r?\n/)){let line='';for(const word of paragraph.split(/\s+/).filter(Boolean)){const next=line?line+' '+word:word;if(width(next,size,bold)<=max||!line)line=width(next,size,bold)<=max?next:fit(word,size,bold,max);else{lines.push(line);line=width(word,size,bold)<=max?word:fit(word,size,bold,max);}}lines.push(line);}return lines;}
// Layout helper: add text/rules top to bottom; new pages start automatically.
function create(){
 const pages=[[]];let y=PAGE.height-PAGE.margin;const page=()=>pages[pages.length-1];
 const api={
  width:PAGE.width-PAGE.margin*2,left:PAGE.margin,
  space(points){y-=points;},
  ensure(points){if(y-points<PAGE.margin+18){pages.push([]);y=PAGE.height-PAGE.margin;}},
  // One line: cells [{text,x (0-based from left margin),w,align,bold,size,colour}]
  row(cells,{size=10,gap=4}={}){api.ensure(size+gap);y-=size;for(const cell of cells){const s=cell.size||size,bold=Boolean(cell.bold),text=fit(cell.text,s,bold,cell.w??api.width),x=PAGE.margin+(cell.x||0)+(cell.align==='right'?(cell.w??api.width)-width(text,s,bold):0);page().push((cell.colour?cell.colour+' rg ':'0 0 0 rg ')+'BT /'+(bold?'F2':'F1')+' '+s+' Tf '+x.toFixed(2)+' '+y.toFixed(2)+' Td ('+encode(text)+') Tj ET');}y-=gap;},
  text(text,{size=10,bold=false,gap=4,colour}={}){for(const line of wrap(text,size,bold,api.width))api.row([{text:line,bold,size,colour}],{size,gap});},
  rule({gap=6,grey=0.8}={}){api.ensure(gap*2);y-=gap;page().push(grey+' G 0.6 w '+PAGE.margin+' '+y.toFixed(2)+' m '+(PAGE.width-PAGE.margin)+' '+y.toFixed(2)+' l S');y-=gap;},
  // Build the PDF file. `footer(page, count)` returns the text printed at the bottom of each page.
  build({title='',footer}={}){
   const objects=[],add=body=>{objects.push(body);return objects.length;};
   const catalog=add(''),pagesRef=add(''),regular=add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'),bold=add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'),info=add('<< /Title ('+encode(title)+') /Producer (OpStack) >>');
   const kids=pages.map((content,index)=>{const foot=footer?footer(index+1,pages.length):'',stream=[...content,...(foot?['0.4 0.4 0.4 rg BT /F1 8 Tf '+PAGE.margin+' 28 Td ('+encode(foot)+') Tj ET']:[])].join('\n'),contents=add('<< /Length '+Buffer.byteLength(stream,'latin1')+' >>\nstream\n'+stream+'\nendstream');return add('<< /Type /Page /Parent '+pagesRef+' 0 R /MediaBox [0 0 '+PAGE.width+' '+PAGE.height+'] /Resources << /Font << /F1 '+regular+' 0 R /F2 '+bold+' 0 R >> >> /Contents '+contents+' 0 R >>');});
   objects[catalog-1]='<< /Type /Catalog /Pages '+pagesRef+' 0 R >>';objects[pagesRef-1]='<< /Type /Pages /Kids ['+kids.map(k=>k+' 0 R').join(' ')+'] /Count '+kids.length+' >>';
   let out='%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';const offsets=[];objects.forEach((body,index)=>{offsets.push(Buffer.byteLength(out,'latin1'));out+=(index+1)+' 0 obj\n'+body+'\nendobj\n';});
   const xref=Buffer.byteLength(out,'latin1');out+='xref\n0 '+(objects.length+1)+'\n0000000000 65535 f \n'+offsets.map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+(objects.length+1)+' /Root '+catalog+' 0 R /Info '+info+' 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
   return Buffer.from(out,'latin1');
  }
 };
 return api;
}
module.exports={create,width,encode,wrap,fit};
