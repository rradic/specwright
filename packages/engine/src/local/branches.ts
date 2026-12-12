/**
 * The item numbers on every local branch (spec #11, ticket #13), read with `git ls-tree` and
 * `git cat-file --batch`, never by checking a branch out.
 */
import { spawn } from "node:child_process"
import { posix } from "node:path"
import { simpleGit } from "simple-git"
import { Unavailable } from "../tracker.js"
import { parseItemFile } from "./format.js"

const LEADING_NUMBER = /^(\d+)-/

/** The number a spec folder or ticket file name starts with, if any. */
export const leadingNumber = (name: string): number | undefined => {
  const m = LEADING_NUMBER.exec(name)
  return m ? Number(m[1]) : undefined
}

/** The name with its leading number replaced by `to`, padded to the same width; the slug stays. */
export const withNumber = (name: string, to: number): string =>
  name.replace(LEADING_NUMBER, (_, digits: string) => `${String(to).padStart(digits.length, "0")}-`)

/**
 * Where a path (relative to the root) sits in the layout: `<specsDir>/<dir>/spec.md` is a spec,
 * `<specsDir>/<dir>/tickets/<name>.md` a ticket; anything else is not an item file.
 */
export function layoutOf(path: string, specsDir: string): { readonly name: string } | undefined {
  const prefix = `${posix.normalize(specsDir).replace(/\/$/, "")}/`
  if (!path.startsWith(prefix)) return undefined
  const parts = path.slice(prefix.length).split("/")
  if (parts.length === 2 && parts[1] === "spec.md") return { name: parts[0] as string }
  if (parts.length === 3 && parts[1] === "tickets" && parts[2]?.endsWith(".md")) return { name: parts[2] }
  return undefined
}

const why = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** The contents of these blobs, by `git cat-file --batch`; a blob git can't give is left out. */
function catFiles(root: string, shas: readonly string[]): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const git = spawn("git", ["cat-file", "--batch"], { cwd: root, stdio: ["pipe", "pipe", "pipe"] })
    const chunks: Buffer[] = []
    const errors: Buffer[] = []
    git.stdout.on("data", (chunk: Buffer) => chunks.push(chunk))
    git.stderr.on("data", (chunk: Buffer) => errors.push(chunk))
    git.on("error", reject)
    git.on("close", (code) => {
      if (code !== 0) return reject(new Error(`git cat-file exited with ${code}: ${Buffer.concat(errors).toString("utf8").trim()}`))
      const out = Buffer.concat(chunks)
      const texts: string[] = []
      let at = 0
      while (at < out.length) {
        const eol = out.indexOf(0x0a, at)
        if (eol < 0) break
        const header = out.toString("utf8", at, eol).split(" ")
        at = eol + 1
        if (header[1] === "missing") continue
        const size = Number(header[2])
        texts.push(out.toString("utf8", at, at + size))
        at += size + 1
      }
      resolve(texts)
    })
    git.stdin.end(shas.map((sha) => `${sha}\n`).join(""))
  })
}

/**
 * Every item number on every local branch: each item file's `id`, and the number its folder or
 * file name starts with (so a malformed file still holds its number).
 */
export async function branchNumbers(root: string, specsDir: string): Promise<number[]> {
  try {
    const git = simpleGit(root)
    const refs = (await git.raw(["for-each-ref", "--format=%(refname)", "refs/heads"])).split("\n").filter(Boolean)
    const numbers: number[] = []
    const blobs = new Set<string>()
    for (const ref of refs) {
      const listing = await git.raw(["ls-tree", "-r", "-z", ref, "--", specsDir])
      for (const entry of listing.split("\0").filter(Boolean)) {
        const tab = entry.indexOf("\t")
        const [, type, sha] = entry.slice(0, tab).split(" ")
        const at = layoutOf(entry.slice(tab + 1), specsDir)
        if (type !== "blob" || !sha || !at) continue
        const n = leadingNumber(at.name)
        if (n !== undefined) numbers.push(n)
        blobs.add(sha)
      }
    }
    for (const text of await catFiles(root, [...blobs])) {
      const parsed = parseItemFile(text)
      if (parsed.ok) numbers.push(parsed.file.id)
    }
    return numbers
  } catch (e) {
    throw new Unavailable(`Can't read the local branches' item numbers: ${why(e)}`)
  }
}
