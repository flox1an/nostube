import { describe, expect, it } from 'vitest'
import { paymentTargets } from './payment-targets'

describe('paymentTargets', () => {
  it('reads payto tags with wallet links only where a scheme exists and the address is plain', () => {
    const targets = paymentTargets({
      tags: [
        ['payto', 'Bitcoin', 'bc1qxq66e0t8d7ugdecwnmv58e90tpry23nc84pg9k'],
        ['payto', 'silent payments', 'sp1qqexample'],
        ['payto', 'XMR', '4AdUndXHHZ6cfufTMvppY6JwXNouMBzSkbLYfpAV5Usx'],
        ['payto', 'monero', '4AdUndXHHZ6cfufTMvppY6JwXNouMBzSkbLYfpAV5Usx'],
        ['payto', 'nano', 'nano_1dctqbmqxfppo9pswbm6kg9d4s4mbraqn8i4m7ob9gnzz91aurmuho48jx3c'],
        ['payto', 'XNO', 'nano_1dctqbmqxfppo9pswbm6kg9d4s4mbraqn8i4m7ob9gnzz91aurmuho48jx3c'],
        ['payto', 'tron', 'TNPeeaaFB7K9cmo4uQpcU32zGK8G1NYqeL'],
        ['payto', 'bitcoin', 'bc1q?amount=21'],
        ['p', 'ignored'],
        ['payto', 'bitcoin', '  '],
        ['payto', 'bitcoin', 'bc1qxq66e0t8d7ugdecwnmv58e90tpry23nc84pg9k'],
      ],
    })
    expect(targets).toEqual([
      {
        type: 'bitcoin',
        address: 'bc1qxq66e0t8d7ugdecwnmv58e90tpry23nc84pg9k',
        uri: 'bitcoin:bc1qxq66e0t8d7ugdecwnmv58e90tpry23nc84pg9k',
      },
      { type: 'bip352', address: 'sp1qqexample', uri: 'bitcoin:?sp=sp1qqexample' },
      {
        type: 'monero',
        address: '4AdUndXHHZ6cfufTMvppY6JwXNouMBzSkbLYfpAV5Usx',
        uri: 'monero:4AdUndXHHZ6cfufTMvppY6JwXNouMBzSkbLYfpAV5Usx',
      },
      {
        type: 'nano',
        address: 'nano_1dctqbmqxfppo9pswbm6kg9d4s4mbraqn8i4m7ob9gnzz91aurmuho48jx3c',
        uri: 'nano:nano_1dctqbmqxfppo9pswbm6kg9d4s4mbraqn8i4m7ob9gnzz91aurmuho48jx3c',
      },
      // `XNO` is the same target as `nano` above, so it is not listed twice.
      // No URI scheme: copy only.
      { type: 'tron', address: 'TNPeeaaFB7K9cmo4uQpcU32zGK8G1NYqeL', uri: undefined },
      // Not a plain address: shown, but never turned into a link with extra parameters.
      { type: 'bitcoin', address: 'bc1q?amount=21', uri: undefined },
    ])
  })
})
