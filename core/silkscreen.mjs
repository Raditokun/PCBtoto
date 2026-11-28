const points=[ [0,0],[.3,0],[.6,0],[0,.25],[.3,.25],[.6,.25],[0,.5],[.3,.5],[.6,.5],[0,.75],[.3,.75],[.6,.75],[0,1],[.3,1],[.6,1] ];
const glyphs={
  A:'c 1 e 68', B:'c0 2567 8ec', C:'2039ce', D:'c02be c', E:'20ce 68', F:'c02 68', G:'2039ce87', H:'0c 2e 68', I:'02 1d ce', J:'02ec9', K:'0c 26e', L:'0ce', M:'c072e', N:'c0e2', O:'02ec0', P:'c0276', Q:'02ec0 7e', R:'c0286 7e', S:'2068ec', T:'02 1d', U:'0ce2', V:'0d2', W:'0c7e2', X:'0e 2c', Y:'072 7d', Z:'02ce',
  0:'02ec0 2c',1:'41d ce',2:'026ce',3:'02ec 78',4:'0682 8e',5:'2068ec',6:'20ce86',7:'02d',8:'02ec0 68',9:'82608 2ec',
  '-':'68','_':'ce','+':'68 4a','/':'2c',':':'44 aa','.':'dd',' ':' '
};

export function silkStrokes({text,x,y,size,layer}) {
  return [...text.toUpperCase()].flatMap((char,index)=>{
    const pattern=glyphs[char]??glyphs[' '];
    const stroke=(token,origin)=>{
      const [sx,sy]=points[parseInt(token,16)];
      return {x:origin+(layer==='back'?-sx:sx)*size,y:y-size+sy*size};
    };
    const origin=x+(layer==='back'?-1:1)*index*.83*size;
    return pattern.split(' ').flatMap(path=>[...path].slice(1).map((token,i)=>{
      const start=stroke(path[i],origin),end=stroke(token,origin);
      if(start.x===end.x&&start.y===end.y)end.x+=.08;
      return [start,end];
    }));
  });
}
