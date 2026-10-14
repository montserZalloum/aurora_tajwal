from pathlib import Path
p=Path(__file__).with_name('money-close.ts');s=p.read_text();s=s.replace("const report:any={actors:","const report:any=JSON.parse(readFileSync(path.join(out,'money-close.json'),'utf8'));const initialUnused={actors:")
a=s.index(' await p2.selectPeriod(');b=s.index(' const cashier=',a)
s=s[:a]+s[b:];s=s.replace('FROM "user"','FROM app_user')
p.with_name('money-close-continue.ts').write_text(s)
