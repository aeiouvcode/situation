import hashlib,base64,os
d=os.path.dirname(os.path.abspath(__file__))
r=lambda f:open(os.path.join(d,f)).read()
js,css,csv=r("app.js"),r("style.css"),r("sample.csv")
h=lambda s:"'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
out=r("template.html").replace("%SCRIPT_HASH%",h(js)).replace("%STYLE_HASH%",h(css)).replace("%STYLE%",css).replace("%DATA%",csv).replace("%SCRIPT%",js)
os.makedirs(os.path.join(d,"..","dist"),exist_ok=True)
open(os.path.join(d,"..","dist","index.html"),"w").write(out); print("ok",len(out))
