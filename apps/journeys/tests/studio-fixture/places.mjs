import {createServer} from 'node:http';

const place = {
  id:'edade34e-75b1-5aba-a31b-da600c8789c4',
  provider_place_id:'wikidata:Q615183',
  status:'active',
};

createServer((request,response)=>{
  const {pathname,searchParams}=new URL(request.url,'http://127.0.0.1:3796');
  response.setHeader('Content-Type','application/json');
  if(pathname==='/rest/v1/places'&&request.method==='GET'){
    const visible=searchParams.get('id')==='in.('+place.id+')'&&searchParams.get('status')==='eq.active';
    response.end(JSON.stringify(visible?[place]:[]));
    return;
  }
  if(pathname==='/rest/v1/kinnso_trip_destination_approvals'&&request.method==='GET'){
    response.end('[]');
    return;
  }
  response.statusCode=pathname==='/health'?200:404;
  response.end('{}');
}).listen(3796,'127.0.0.1');
