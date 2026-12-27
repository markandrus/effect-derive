// What an explicit-stack backend would emit for example/Expr.ts: the recipe of ./List.ts on a type with several
// recursive fields and an array of children. Here a resumed frame may enter another child, so the two loops sit in
// an outer one.

import type { Kind, TypeLambda } from '@markandrus/effect-derive-runtime/HKT'
import type { Applicative } from '@markandrus/effect-derive-runtime/typeclass/Applicative'
import type { Expr } from '../../example/Expr.ts'

/** A list that grows at its end and shares everything before it: what `traverse` collects the `Add` arguments in. */
type Snoc<B> = readonly [Snoc<B>, B] | null

function fromSnoc<B>(snoc: Snoc<B>): Array<B> {
  const bs: Array<B> = []
  for (let cur = snoc; cur !== null; cur = cur[0]) bs.push(cur[1])
  return bs.reverse()
}

type Neg<Ann> = Extract<Expr<Ann>, { type: 'Neg' }>
type Add<Ann> = Extract<Expr<Ann>, { type: 'Add' }>
type Let<Ann> = Extract<Expr<Ann>, { type: 'Let' }>

type MapExprFrame<Ann, B> =
  | { at: 'Neg.arg'; self: Neg<Ann>; ann: B }
  | { at: 'Add.args'; self: Add<Ann>; ann: B; i: number; args: Array<Expr<B>> }
  | { at: 'Let.value'; self: Let<Ann>; ann: B }
  | { at: 'Let.body'; self: Let<Ann>; ann: B; value: Expr<B> }

export function mapExpr<Ann, B>(root: Expr<Ann>, f: (a: Ann) => B): Expr<B> {
  const stack: Array<MapExprFrame<Ann, B>> = []
  let self = root
  let ret: Expr<B>
  for (;;) {
    call: for (;;) {
      switch (self.type) {
        case 'Lit':
          ret = { ...self, ann: f(self.ann) }
          break call
        case 'Var':
          ret = { ...self, ann: f(self.ann) }
          break call
        case 'Neg':
          stack.push({ at: 'Neg.arg', self, ann: f(self.ann) })
          self = self.arg
          continue
        case 'Add': {
          const ann = f(self.ann)
          if (self.args.length === 0) {
            ret = { ...self, ann, args: [] }
            break call
          }
          stack.push({ at: 'Add.args', self, ann, i: 0, args: [] })
          self = self.args[0]
          continue
        }
        case 'Let':
          stack.push({ at: 'Let.value', self, ann: f(self.ann) })
          self = self.value
          continue
      }
    }
    resume: for (;;) {
      const frame = stack.pop()
      if (frame === undefined) return ret
      switch (frame.at) {
        case 'Neg.arg':
          ret = { ...frame.self, ann: frame.ann, arg: ret }
          continue
        case 'Add.args':
          frame.args.push(ret)
          if (++frame.i < frame.self.args.length) {
            stack.push(frame)
            self = frame.self.args[frame.i]
            break resume
          }
          ret = { ...frame.self, ann: frame.ann, args: frame.args }
          continue
        case 'Let.value':
          stack.push({ at: 'Let.body', self: frame.self, ann: frame.ann, value: ret })
          self = frame.self.body
          break resume
        case 'Let.body':
          ret = { ...frame.self, ann: frame.ann, value: frame.value, body: ret }
          continue
      }
    }
  }
}

// `Neg.arg` and `Let.body` are tail calls and need no frame.
type ReduceExprFrame<Ann> = { at: 'Add.args'; self: Add<Ann>; i: number } | { at: 'Let.value'; self: Let<Ann> }

export function reduceExpr<Ann, B>(root: Expr<Ann>, b: B, f: (b: B, a: Ann) => B): B {
  const stack: Array<ReduceExprFrame<Ann>> = []
  let self = root
  for (;;) {
    call: for (;;) {
      switch (self.type) {
        case 'Lit':
          b = f(b, self.ann)
          break call
        case 'Var':
          b = f(b, self.ann)
          break call
        case 'Neg':
          b = f(b, self.ann)
          self = self.arg
          continue
        case 'Add':
          b = f(b, self.ann)
          if (self.args.length === 0) break call
          stack.push({ at: 'Add.args', self, i: 0 })
          self = self.args[0]
          continue
        case 'Let':
          b = f(b, self.ann)
          stack.push({ at: 'Let.value', self })
          self = self.value
          continue
      }
    }
    resume: for (;;) {
      const frame = stack.pop()
      if (frame === undefined) return b
      switch (frame.at) {
        case 'Add.args':
          if (++frame.i < frame.self.args.length) {
            stack.push(frame)
            self = frame.self.args[frame.i]
            break resume
          }
          continue
        case 'Let.value':
          self = frame.self.body
          break resume
      }
    }
  }
}

type TraverseExprFrame<F extends TypeLambda, Ann, B, R, O, E> =
  | { at: 'Neg.arg'; self: Neg<Ann>; ann: Kind<F, R, O, E, B> }
  | { at: 'Add.args'; self: Add<Ann>; ann: Kind<F, R, O, E, B>; i: number; args: Kind<F, R, O, E, Snoc<Expr<B>>> }
  | { at: 'Let.value'; self: Let<Ann>; ann: Kind<F, R, O, E, B> }
  | { at: 'Let.body'; self: Let<Ann>; annAndValue: Kind<F, R, O, E, [B, Expr<B>]> }

export function traverseExpr<F extends TypeLambda>(F: Applicative<F>) {
  return function go<Ann, B, R, O, E>(root: Expr<Ann>, f: (a: Ann) => Kind<F, R, O, E, B>): Kind<F, R, O, E, Expr<B>> {
    const stack: Array<TraverseExprFrame<F, Ann, B, R, O, E>> = []
    let self = root
    let ret: Kind<F, R, O, E, Expr<B>>
    for (;;) {
      call: for (;;) {
        switch (self.type) {
          case 'Lit': {
            const node = self
            ret = F.map(f(node.ann), (v1): Expr<B> => ({ ...node, ann: v1 }))
            break call
          }
          case 'Var': {
            const node = self
            ret = F.map(f(node.ann), (v1): Expr<B> => ({ ...node, ann: v1 }))
            break call
          }
          case 'Neg':
            stack.push({ at: 'Neg.arg', self, ann: f(self.ann) })
            self = self.arg
            continue
          case 'Add': {
            const node = self
            const ann = f(node.ann)
            const args = F.of<Snoc<Expr<B>>, R, O, E>(null)
            if (node.args.length === 0) {
              ret = F.map(
                F.product(
                  ann,
                  F.map(args, (snoc): ReadonlyArray<Expr<B>> => fromSnoc(snoc))
                ),
                ([v1, v2]): Expr<B> => ({ ...node, ann: v1, args: v2 })
              )
              break call
            }
            stack.push({ at: 'Add.args', self: node, ann, i: 0, args })
            self = node.args[0]
            continue
          }
          case 'Let':
            stack.push({ at: 'Let.value', self, ann: f(self.ann) })
            self = self.value
            continue
        }
      }
      resume: for (;;) {
        const frame = stack.pop()
        if (frame === undefined) return ret
        switch (frame.at) {
          case 'Neg.arg': {
            const node = frame.self
            ret = F.map(F.product(frame.ann, ret), ([v1, v2]): Expr<B> => ({ ...node, ann: v1, arg: v2 }))
            continue
          }
          case 'Add.args': {
            const node = frame.self
            frame.args = F.product(frame.args, ret) as Kind<F, R, O, E, Snoc<Expr<B>>>
            if (++frame.i < node.args.length) {
              stack.push(frame)
              self = node.args[frame.i]
              break resume
            }
            ret = F.map(
              F.product(
                frame.ann,
                F.map(frame.args, (snoc): ReadonlyArray<Expr<B>> => fromSnoc(snoc))
              ),
              ([v1, v2]): Expr<B> => ({ ...node, ann: v1, args: v2 })
            )
            continue
          }
          case 'Let.value':
            stack.push({ at: 'Let.body', self: frame.self, annAndValue: F.product(frame.ann, ret) })
            self = frame.self.body
            break resume
          case 'Let.body': {
            const node = frame.self
            ret = F.map(
              F.product(frame.annAndValue, ret),
              ([[v1, v2], v3]): Expr<B> => ({ ...node, ann: v1, value: v2, body: v3 })
            )
            continue
          }
        }
      }
    }
  }
}
