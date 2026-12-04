import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const moduleFile = 'src/services/markdown/normalizeMath.ts'
const patchPath = path.join(project, 'webview', 'patches', '0001-dsh-integration.patch')

function sourceFromPatch(file) {
  const lines = readFileSync(patchPath, 'utf8').replace(/\r\n/g, '\n').split('\n')
  const start = lines.findIndex(line => line.startsWith(`diff --git a/${file} b/${file}`))
  assert.notEqual(start, -1, `补丁里没有 ${file}`)
  const kept = []
  let inHunk = false
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index]
    if (line.startsWith('diff --git ')) break
    if (line.startsWith('@@')) {
      inHunk = true
      continue
    }
    if (!inHunk || line.startsWith('\\') || line.startsWith('-')) continue
    if (line.startsWith('+')) kept.push(line.slice(1))
    else if (line.startsWith(' ')) kept.push(line.slice(1))
  }
  return kept.join('\n')
}

let tempDir
function frontendModuleUrl(file) {
  const vendorFile = path.join(project, 'webview', 'vendor', 'chat-demo', file)
  if (existsSync(vendorFile)) {
    return pathToFileURL(vendorFile).href
  }
  tempDir ??= mkdtempSync(path.join(tmpdir(), 'chat-in-dsh-math-'))
  const target = path.join(tempDir, path.basename(file))
  writeFileSync(target, sourceFromPatch(file), 'utf8')
  return pathToFileURL(target).href
}

const { normalizeDisplayMath } = await import(frontendModuleUrl(moduleFile))

test.after(() => {
  if (tempDir) rmSync(tempDir, { recursive: true, force: true })
})

test('多行 \\[...\\] 闭合围栏后紧跟标点时拆到下一行', () => {
  const input = '前面正文\n\n\\[\nE = mc^2\n\\]。\n\n后面正常段落。'
  const expected = '前面正文\n\n\\[\nE = mc^2\n\\]\n。\n\n后面正常段落。'
  assert.equal(normalizeDisplayMath(input), expected)
})

test('单行 \\[...\\] 闭合后紧跟标点或解释文字时规范为多行块级公式', () => {
  assert.equal(
    normalizeDisplayMath('\\[ E = mc^2 \\]。'),
    '\\[\nE = mc^2\n\\]\n。'
  )
  assert.equal(
    normalizeDisplayMath('\\[ E = mc^2 \\]，其中 $c$ 为光速。'),
    '\\[\nE = mc^2\n\\]\n，其中 $c$ 为光速。'
  )
})

test('列表和引用容器内的块级公式保留续行前缀', () => {
  const listInput = '- 结论：\n  \\[\n  a^2 + b^2 = c^2\n  \\]。'
  assert.equal(
    normalizeDisplayMath(listInput),
    '- 结论：\n  \\[\n  a^2 + b^2 = c^2\n  \\]\n  。'
  )

  const quoteInput = '> \\[\n> x + y = 1\n> \\]。'
  assert.equal(
    normalizeDisplayMath(quoteInput),
    '> \\[\n> x + y = 1\n> \\]\n> 。'
  )
})

test('$$ 块级公式闭合后紧跟标点同样拆行', () => {
  assert.equal(
    normalizeDisplayMath('$$\nE = mc^2\n$$。'),
    '$$\nE = mc^2\n$$\n。'
  )
  assert.equal(
    normalizeDisplayMath('$$ E = mc^2 $$。'),
    '$$\nE = mc^2\n$$\n。'
  )
})

test('围栏代码块内的公式原样保留不改写', () => {
  const fenced = '```tex\n\\[\nE = mc^2\n\\]。\n```\n\n~~~markdown\n\\[ a = 1 \\]。\n~~~'
  assert.equal(normalizeDisplayMath(fenced), fenced)
})

test('转义反斜杠 \\\\] 不误判为闭合围栏，流式未闭合与行内公式不受影响', () => {
  const escaped = '\\[\na \\\\] b\n\\]。'
  assert.equal(normalizeDisplayMath(escaped), '\\[\na \\\\] b\n\\]\n。')

  const streaming = '\\[\nE = mc^2'
  assert.equal(normalizeDisplayMath(streaming), streaming)

  const inline = '公式为 \\[ E = mc^2 \\]，其中 $c$ 为光速。'
  assert.equal(normalizeDisplayMath(inline), inline)
})

const vendorNodeModules = path.join(project, 'webview', 'vendor', 'chat-demo', 'node_modules')
test(
  '端到端 AST：归一化后 micromark-extension-llm-math 正确闭合且不吞后续段落',
  { skip: !existsSync(path.join(vendorNodeModules, 'micromark-extension-llm-math', 'index.js')) },
  async () => {
    const { fromMarkdown } = await import(
      pathToFileURL(path.join(vendorNodeModules, 'mdast-util-from-markdown', 'index.js')).href
    )
    const { mathFromMarkdown } = await import(
      pathToFileURL(path.join(vendorNodeModules, 'mdast-util-math', 'index.js')).href
    )
    const { math } = await import(
      pathToFileURL(path.join(vendorNodeModules, 'micromark-extension-llm-math', 'index.js')).href
    )

    const parse = (text) =>
      fromMarkdown(normalizeDisplayMath(text), {
        extensions: [math({ singleDollarTextMath: true })],
        mdastExtensions: [mathFromMarkdown()],
      })

    const ast = parse('前面正文\n\n\\[\nE = mc^2\n\\]。\n\n后面正常段落，还有 **加粗**。')
    assert.equal(ast.children.length, 4)
    assert.equal(ast.children[0].type, 'paragraph')
    assert.equal(ast.children[1].type, 'math')
    assert.equal(ast.children[1].value, 'E = mc^2')
    assert.equal(ast.children[2].type, 'paragraph')
    assert.equal(ast.children[3].type, 'paragraph')
    assert.ok(ast.children[3].children.some((node) => node.type === 'strong'))

    const singleLine = parse('\\[ a^2 + b^2 = c^2 \\]。\n\n下一段')
    assert.equal(singleLine.children[0].type, 'math')
    assert.equal(singleLine.children[0].value, 'a^2 + b^2 = c^2')
    assert.equal(singleLine.children[1].type, 'paragraph')
    assert.equal(singleLine.children[2].type, 'paragraph')

    // 真实案例：有序列表内缩进 3 格的 \[，但公式体缩进 1 格、闭合 \] 顶格（0 格）
    const listLazy = parse(
      '3. **计算**：符号为正，乘以元素 \\(1\\)。\n' +
        '   \\[\n' +
        ' 1 \\times [(-1 \\times 1) - (4 \\times 3)] = 1 \\times (-1 - 12) = -13 \n' +
        '\\]\n' +
        '   这就得到了图里的第一项 **-13**。'
    )
    assert.equal(listLazy.children.length, 1)
    assert.equal(listLazy.children[0].type, 'list')
    const item = listLazy.children[0].children[0]
    assert.equal(item.children.length, 3)
    assert.equal(item.children[1].type, 'math')
    assert.equal(
      item.children[1].value.trim(),
      '1 \\times [(-1 \\times 1) - (4 \\times 3)] = 1 \\times (-1 - 12) = -13'
    )
    assert.equal(item.children[2].type, 'paragraph')
  }
)
