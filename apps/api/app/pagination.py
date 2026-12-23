"""SQL pagination. Keep array responses for existing API consumers; expose totals in headers."""
import math
from fastapi import HTTPException, Request, Response
from sqlalchemy import func, select, or_

def text_condition(db,column,pattern):
    value=func.FF_CASEFOLD(column) if db.bind.dialect.name=='sqlite' else func.lower(column)
    return value.like(pattern.casefold(),escape='\\')

def page_query(db, query, page=1, page_size=25):
    if db.bind.dialect.name=='sqlite':
        connection=db.connection()
        if not connection.info.get('ff_casefold'):
            connection.connection.driver_connection.create_function('FF_CASEFOLD',1,lambda value:str(value or '').casefold(),deterministic=True)
            connection.info['ff_casefold']=True
    if not 1 <= page <= 100000 or not 1 <= page_size <= 100:
        raise HTTPException(422, 'Trang phải từ 1; số bản ghi mỗi trang từ 1 đến 100.')
    total=db.scalar(select(func.count()).select_from(query.order_by(None).subquery()))
    pages=max(1,math.ceil(total/page_size));page=min(page,pages)
    rows=list(db.scalars(query.offset((page-1)*page_size).limit(page_size)).unique())
    return rows,{'page':page,'page_size':page_size,'total':total,'pages':pages}

def list_page(db, query, request:Request, response:Response):
    term=request.query_params.get('q','').strip()[:100]
    if term:
        entity=query.column_descriptions[0].get('entity')
        fields=[getattr(entity,k) for k in ('code','name','plate','username','contact_name','reason','title') if entity is not None and hasattr(entity,k)]
        pattern='%'+term.replace('\\','\\\\').replace('%','\\%').replace('_','\\_')+'%'
        if fields:query=query.where(or_(*(text_condition(db,f,pattern) for f in fields)))
    try:page=int(request.query_params.get('page',1));size=int(request.query_params.get('page_size',25))
    except ValueError:raise HTTPException(422,'Trang và số bản ghi phải là số nguyên.')
    rows,meta=page_query(db,query,page,size)
    for key,value in meta.items():response.headers['X-Pagination-'+key.replace('_','-')]=str(value)
    return rows
