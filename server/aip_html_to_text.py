"""Turn UK eAIP HTML pages into plain text for the parsers. AIRAC amendment mark-up is resolved: text inside
<del class="AmdtDeletedAIRAC"> (deleted by this AIRAC) is dropped, <ins> (inserted) is kept."""
import re, html, glob, os, sys
def to_text(h):
    h = re.sub(r'<(script|style)[^>]*>.*?</\1>', ' ', h, flags=re.S)
    h = re.sub(r'<del\b[^>]*>.*?</del>', ' ', h, flags=re.S)
    t = re.sub(r'<[^>]+>', ' ', h)
    return html.unescape(re.sub(r'\s+', ' ', t))
if __name__ == '__main__':
    d = sys.argv[1]
    for f in glob.glob(os.path.join(d, '*.html')):
        open(f[:-5] + '.txt', 'w').write(to_text(open(f, encoding='utf-8', errors='replace').read()))
