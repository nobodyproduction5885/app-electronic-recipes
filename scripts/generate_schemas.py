"""Maintain the published product-owned v1 data shapes. Runtime semantic checks remain in validation.ts."""
import json
from pathlib import Path
root=Path(__file__).resolve().parents[1]
ID={'type':'string','pattern':'^[A-Za-z0-9][A-Za-z0-9._:/-]*$','minLength':1,'maxLength':128}
def text(n=4000,empty=False):return {'type':'string','maxLength':n,'minLength':0 if empty else 1}
def enum(*v):return {'enum':list(v)}
def array(v,n=1000,minimum=0):return {'type':'array','items':v,'maxItems':n,'minItems':minimum}
def obj(props,optional=()):return {'type':'object','properties':props,'required':[k for k in props if k not in optional],'additionalProperties':False}
def integer(a=0,b=100000):return {'type':'integer','minimum':a,'maximum':b}
def ref(name):return {'$ref':'#/$defs/'+name}
TS={'type':'string','format':'date-time','maxLength':40};BOOL={'type':'boolean'};NULL={'type':'null'}
qty=obj({'value':{'type':'string','pattern':r'^\d{1,12}(\.\d{1,9})?$'},'unit':enum('each','m','cm','mm','g','kg','ml','l','V','mV','A','mA','W','mW','ohm','kohm','Mohm')})
diagram=obj({'components':array(obj({'id':ID,'label':text(100),'kind':text(60),'x':integer(0,1200),'y':integer(0,800)}),80),'connections':array(obj({'id':ID,'from':ID,'to':ID,'label':text(120,True)}),150)})
constraint=obj({'spec':ID,'op':enum('eq','gte','lte'),'value':text(120),'unit':text(16)},['unit'])
requirement=obj({'id':ID,'label':text(200),'quantity':ref('quantity'),'role':enum('consumable','tool','installed','borrowed'),'alternatives':array(obj({'id':ID,'kind':ID,'label':text(200),'constraints':array(constraint,20)}),8,1),'splitLots':BOOL})
recipe=obj({'format':{'const':'electronic-recipes.recipe'},'version':{'const':1},'id':ID,'revision':integer(1),'title':text(160),'summary':text(1600),'outcome':text(1000),'category':text(100),'tags':array(text(200),40),'minutes':integer(1),'difficulty':enum('beginner','intermediate','advanced'),'policy':enum('electronics.v1','neutral.v1'),'review':obj({'state':enum('draft','reviewed'),'reviewer':text(160,True),'reviewedAt':{'anyOf':[TS,NULL]},'note':text(1000,True)}),'provenance':enum('synthetic','owner-authored','ai-draft'),'safety':array(text(200),30),'requirements':array(requirement,40,1),'steps':array(obj({'id':ID,'title':text(200),'instruction':text(),'requiresEvidence':BOOL,'prerequisites':array(text(200),40)}),100,1),'outputs':array(obj({'label':text(200),'quantity':ref('quantity'),'role':enum('output','byproduct','recoverable')}),40),'yield':ref('quantity'),'skillRefs':array(text(200),40),'achievements':array(obj({'id':ID,'title':text(160),'ruleRevision':ID}),20),'references':array(obj({'title':text(200),'url':{'type':'string','format':'uri','pattern':'^https://','maxLength':2000}}),30),'board':obj({'manufacturer':text(160),'model':text(160),'revision':text(100),'datasheet':{'type':'string','format':'uri','pattern':'^https://'},'confirmed':BOOL}),'diagram':ref('diagram')},['board'])
spec=obj({'value':text(200),'unit':text(16),'confirmed':BOOL,'source':text(500)},['unit','source'])
item=obj({'id':ID,'name':text(200),'kind':ID,'quantity':{'anyOf':[ref('quantity'),NULL]},'condition':enum('usable','unknown','damaged'),'identity':enum('confirmed','unconfirmed'),'availability':enum('available','installed','loaned','unknown'),'specifications':{'type':'object','maxProperties':50,'additionalProperties':spec},'tags':array(text(200),40),'location':text(200,True)},['location'])
snapshot=obj({'format':{'const':'electronic-recipes.inventory-projection'},'version':{'const':1},'producer':obj({'id':ID,'revision':ID,'contract':ID}),'observedAt':TS,'exportedAt':TS,'coverage':obj({'state':enum('partial','complete'),'kinds':array(text(200),100)}),'items':array(item,5000),'provenance':enum('synthetic','owner-export')})
receipt=obj({'format':{'const':'electronic-recipes.exchange-receipt'},'version':{'const':1},'id':ID,'eventId':ID,'payloadHash':{'type':'string','pattern':'^[a-f0-9]{64}$'},'channel':enum('inventory','progression'),'subject':ID,'sourceRevision':integer(1),'receiverId':ID,'receiverRevision':ID,'status':enum('accepted','rejected'),'occurredAt':TS,'note':text(1000,True)})
progress=obj({'format':{'const':'electronic-recipes.progression-projection'},'version':{'const':1},'producer':ID,'revision':ID,'subject':ID,'observedAt':TS,'awards':array(obj({'id':ID,'title':text(160),'ruleRevision':ID,'status':enum('earned','revoked'),'sourceEventId':ID}),2000)})
actual=obj({'itemId':ID,'quantity':ref('quantity'),'disposition':enum('used','installed','returned','lost')})
for name,schema in [('recipe',recipe),('inventory-projection',snapshot),('exchange-receipt',receipt),('progression-projection',progress),('diagram',diagram),('actual-parts',array(actual,100))]:
    value={'$schema':'https://json-schema.org/draft/2020-12/schema','$id':'urn:electronic-recipes:'+name+':1','title':'Electronic Recipes '+name+' v1','description':'Product-owned candidate. Structural validation alone does not establish semantic consistency, actual stock, electrical safety or producer adoption.',**schema,'$defs':{'quantity':qty,'diagram':diagram}}
    (root/'schemas'/f'{name}.v1.schema.json').write_text(json.dumps(value,indent=2)+'\n')
