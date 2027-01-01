#!/usr/bin/env python3
"""Offline E5 inference. No network, no remote code, no user query persistence."""
import argparse, hashlib, json, os, sys
from pathlib import Path
import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer
MODEL_SHA = 'f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193'
TOKENIZER_SHA = '0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39'
DIM=384
class Encoder:
    def __init__(self, base):
        base=Path(base)
        for name,expected in [('tokenizer.json',TOKENIZER_SHA),('onnx/model_quantized.onnx',MODEL_SHA)]:
            p=base/name
            h=hashlib.sha256()
            with p.open('rb') as f:
                for block in iter(lambda:f.read(1024*1024),b''): h.update(block)
            actual=h.hexdigest()
            if actual!=expected: raise ValueError('model checksum mismatch')
        self.tokenizer=Tokenizer.from_file(str(base/'tokenizer.json'))
        self.tokenizer.enable_truncation(max_length=384)
        self.tokenizer.enable_padding(pad_id=1,pad_token='<pad>')
        opts=ort.SessionOptions(); opts.intra_op_num_threads=min(4,os.cpu_count() or 1); opts.inter_op_num_threads=1
        self.session=ort.InferenceSession(str(base/'onnx/model_quantized.onnx'),sess_options=opts,providers=['CPUExecutionProvider'])
    def encode(self, texts, batch=24):
        out=[]
        for i in range(0,len(texts),batch):
            enc=self.tokenizer.encode_batch(texts[i:i+batch]); ids=np.array([x.ids for x in enc],dtype=np.int64); mask=np.array([x.attention_mask for x in enc],dtype=np.int64)
            arrays={'input_ids':ids,'attention_mask':mask,'token_type_ids':np.zeros_like(ids)}
            result=self.session.run(None,{x.name:arrays[x.name] for x in self.session.get_inputs()})[0]
            vec=(result*mask[:,:,None]).sum(1)/np.maximum(mask.sum(1,keepdims=True),1)
            vec=vec/np.maximum(np.linalg.norm(vec,axis=1,keepdims=True),1e-12)
            out.append(vec.astype('<f4'))
        return np.concatenate(out,axis=0) if out else np.empty((0,DIM),dtype='<f4')
def main():
    p=argparse.ArgumentParser();p.add_argument('model');p.add_argument('--build');p.add_argument('--batch-file');p.add_argument('--output');args=p.parse_args(); e=Encoder(args.model)
    if args.build:
        rows=[json.loads(line) for line in Path(args.build).read_text().splitlines() if line.strip()]
        dest=Path(args.output); dest.parent.mkdir(parents=True,exist_ok=True)
        tmp=dest.with_suffix('.tmp'); count=0
        with tmp.open('wb') as f:
            for i in range(0,len(rows),48):
                values=e.encode(['passage: '+r['text'] for r in rows[i:i+48]])
                f.write(values.tobytes()); count+=len(values)
                if i%480==0: print(f'{count}/{len(rows)}',file=sys.stderr,flush=True)
        os.replace(tmp,dest); print(json.dumps({'count':count,'dim':DIM}));return
    if args.batch_file:
        q=json.loads(Path(args.batch_file).read_text()); v=e.encode(['query: '+x for x in q]); v.tofile(args.output);return
    for line in sys.stdin:
        try:
            query=json.loads(line)
            if not isinstance(query,str) or not 1<=len(query)<=2000: raise ValueError('invalid query')
            print(json.dumps(e.encode(['query: '+query])[0].tolist(),separators=(',',':')),flush=True)
        except Exception: print('null',flush=True)
if __name__=='__main__':main()
