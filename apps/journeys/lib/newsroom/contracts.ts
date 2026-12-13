import type {PublicLanguage} from '../seo/public-language';

export type Key = {
  category: 'destinations'|'shopping'|'dining';
  slug: string;
  locale: PublicLanguage;
};
export type Draft = {
  title:string;
  description:string;
  author:string;
  body:string;
  photoId:string|null;
  alt:string;
};
export type Edition = Key & {
  revision:number;
  state:'draft'|'review'|'published'|'withdrawn';
  live:boolean;
  updatedAt:string|null;
  draft:Draft;
  imported:boolean;
};
export type Brief = Key & {
  title:string;
  revision:number;
  state:Edition['state']|'imported';
  live:boolean;
  updatedAt:string|null;
};
export type Version = {revision:number; action:string; updatedAt:string; title:string};
export type Photo = {
  id:string; filename:string; credit:string; source:string;
  license:string; width:number; height:number; updatedAt:string; retired:boolean;
};
export type Detail = {edition:Edition;history:Version[];languages:PublicLanguage[];photo:Photo|null};
export type Published = {withdrawn:true}|{
  withdrawn:false; draft:Draft; imported:boolean; publishedAt:string; updatedAt:string; photo:Photo|null;
};
export type PublicBrief = Brief & {imported:boolean; publishedAt:string|null};
