#!/usr/bin/env python3
"""Read-only Google models.list verification; never performs inference."""
import datetime
import json
import os
import pathlib
import urllib.parse
import urllib.request

REQUESTED = ['gemini-4-carbon', 'gemini-4-neon', 'gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']
LEGACY = ['gemini-4-argon', 'gemini-3.1-pro-preview', 'gemini-3-flash-preview', 'gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-1.5-pro']
key = os.environ.get('GOOGLE_AI_API_KEY')
if not key:
    raise SystemExit('GOOGLE_AI_API_KEY is not available; no request performed.')
models = []
token = None
pages = 0
for _ in range(20):
    query = {'pageSize': '1000'}
    if token:
        query['pageToken'] = token
    url = 'https://generativelanguage.googleapis.com/v1beta/models?' + urllib.parse.urlencode(query)
    request = urllib.request.Request(url, headers={'x-goog-api-key': key, 'Accept': 'application/json'})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            data = json.load(response)
    except Exception as error:
        raise SystemExit('models.list failed: ' + type(error).__name__)
    models.extend(data.get('models', []))
    pages += 1
    token = data.get('nextPageToken')
    if not token:
        break
else:
    raise SystemExit('Pagination exceeded bound; no complete evidence saved.')
by_id = {m['name'].removeprefix('models/'): m for m in models}
def check(model_id):
    m = by_id.get(model_id)
    return {'id': model_id, 'returned': m is not None, 'generateContent': bool(m and 'generateContent' in m.get('supportedGenerationMethods', [])), 'metadata': m}
evidence = {'verifiedAtUtc': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'endpoint': 'GET https://generativelanguage.googleapis.com/v1beta/models', 'pages': pages, 'modelCount': len(models), 'requested': [check(i) for i in REQUESTED], 'retained': [check(i) for i in LEGACY]}
path = pathlib.Path(__file__).resolve().parent.parent / 'docs' / 'gemini-model-list-2026-12-14.json'
path.write_text(json.dumps(evidence, ensure_ascii=False, indent=2) + '\n')
for group in ['requested', 'retained']:
    print(group + ':')
    for row in evidence[group]:
        print(row['id'], 'returned=' + str(row['returned']), 'generateContent=' + str(row['generateContent']))
print('Pages:', pages, 'Models:', len(models), 'Sanitized evidence:', path)
