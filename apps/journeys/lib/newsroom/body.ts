import sanitizeHtml from 'sanitize-html';
import type {ArticleBlock, PublicArticle} from '../seo/public-article.ts';
import type {Draft} from './contracts.ts';

function plain(html:string) {
  return sanitizeHtml(html.replace(/<br\s*\/?>|<\/(?:p|div|li|tr|h[1-6])>/gi,'\n'),{allowedTags:[],allowedAttributes:{}})
    .replace(/&quot;/g,'"').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&#39;/g,"'")
    .replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/\n{2,}/g,'\n').trim();
}
function asText(block: ArticleBlock) {
  return [block.title && '## '+block.title,block.subtitle && '### '+block.subtitle,plain(block.html),
    ...block.fields.map(field=>field.label), ...block.images.map(image=>image.description)]
    .filter(Boolean).join('\n\n');
}
export function importedDraft(article:PublicArticle):Draft {
  // Some legacy summaries contain raw angle brackets or remnants of an image
  // credit. Normalize the editable summary only. Never rewrite the source HTML.
  const description=article.description.replace(/\/?span>/gi,' ').replace(/[<>\r\n]/g,' ').replace(/\s+/g,' ').trim();
  return {title:article.title,description,author:article.author??'',
    body:article.blocks.map(asText).filter(Boolean).join('\n\n')||article.summary,
    photoId:null,alt:''};
}
function escapeText(value:string) {
  return value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
}

// Never interpret pasted text or model output as HTML. Preserve already-sanitized
// imported blocks (links, field labels, image credits) if the editor left them intact.
export function publishedBlocks(body:string,base:PublicArticle|null):ArticleBlock[] {
  if(base && importedDraft(base).body===body)return base.blocks;
  const sections=body.trim().split(/\n\s*\n/).map(s=>s.trim()).filter(Boolean);
  const candidates=new Map<string,Array<{pieces:string[];block:ArticleBlock;ordinal:number}>>();
  const original=base?.blocks??[];
  const media:number[]=[];
  const positions=new Map<number,number>();
  for(const [ordinal,block] of original.entries()) {
    const pieces=asText(block).split(/\n\s*\n/).map(s=>s.trim()).filter(Boolean);
    if(!pieces.length){
      // A text-only editor cannot express deletion of images without captions.
      if(block.image||block.images.length||/<img\b/i.test(block.html))media.push(ordinal);
      continue;
    }
    const group=candidates.get(pieces[0])??[];
    group.push({pieces,block,ordinal});
    candidates.set(pieces[0],group);
  }
  const result:ArticleBlock[]=[];
  for(let i=0;i<sections.length;){
    const s=sections[i];
    const group=candidates.get(s);
    const index=group?.findIndex(({pieces})=>pieces.every((value,n)=>value===sections[i+n]))??-1;
    if(group && index>=0){
      const {pieces,block,ordinal}=group.splice(index,1)[0];
      positions.set(ordinal,result.length);
      result.push({...block,id:String(result.length+1)});
      i+=pieces.length;
      continue;
    }
    const heading=/^(##|###) ([^\n]+)$/.exec(s);
    result.push({id:String(result.length+1),type:'text',title:heading?.[1]==='##'?heading[2]:'',
      subtitle:heading?.[1]==='###'?heading[2]:'',html:heading?'':'<p>'+escapeText(s).replaceAll('\n','<br>')+'</p>',
      fields:[],images:[],image:null});
    i++;
  }
  if(!media.length)return result;
  // Keep each run of standalone images next to its surviving paragraph. If
  // both neighbours changed, preserve its original order within the article.
  for(let i=0;i<media.length;){
    const start=media[i++];
    while(i<media.length && media[i]===media[i-1]+1)i++;
    const end=media[i-1]+1;
    const before=positions.get(start-1),after=positions.get(end);
    const inserted=i-(end-start);
    const at=before!==undefined ? before+1+inserted : after!==undefined ? after+inserted : start;
    result.splice(at,0,...original.slice(start,end));
  }
  return result.map((block,index)=>({...block,id:String(index+1)}));
}
