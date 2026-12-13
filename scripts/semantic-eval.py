"""Read documented fixture input from stdin. Emit real local multilingual E5 embeddings.

No HTTP calls and no user data. See docs/SEMANTIC_SEARCH.md for the optional model setup.
"""
import json
import sys
from pathlib import Path

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

model_dir = Path(sys.argv[1])
texts = json.load(sys.stdin)
options = ort.SessionOptions()
options.intra_op_num_threads = 2
options.inter_op_num_threads = 1
model = ort.InferenceSession(str(model_dir / "model.onnx"), options, providers=["CPUExecutionProvider"])
tokenizer = Tokenizer.from_file(str(model_dir / "tokenizer.json"))
tokenizer.enable_padding(pad_id=1, pad_token="<pad>")
tokenizer.enable_truncation(max_length=512)
inputs = tokenizer.encode_batch(texts)
mask = np.array([x.attention_mask for x in inputs], dtype=np.int64)
values = {"input_ids": np.array([x.ids for x in inputs], dtype=np.int64), "attention_mask": mask}
if "token_type_ids" in [item.name for item in model.get_inputs()]:
    values["token_type_ids"] = np.array([x.type_ids for x in inputs], dtype=np.int64)
hidden = model.run(None, values)[0]
pooled = (hidden * mask[:, :, None]).sum(axis=1) / mask.sum(axis=1)[:, None]
json.dump(pooled.tolist(), sys.stdout, separators=(",", ":"))
