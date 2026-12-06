/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/epoch.json`.
 */
export type Epoch = {
  "address": "ER8SSfvp7roW6asG429Uv3mHY1aEd1jxGBdigLu27284",
  "metadata": {
    "name": "epoch",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "Epoch - Frequent Batch Auction perpetual-futures exchange on Solana"
  },
  "instructions": [
    {
      "name": "cancelOrder",
      "docs": [
        "Cancel an active order before its target batch closes."
      ],
      "discriminator": [
        95,
        129,
        237,
        240,
        8,
        49,
        223,
        132
      ],
      "accounts": [
        {
          "name": "market",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "batch",
          "writable": true
        },
        {
          "name": "user",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  115,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "owner",
          "writable": true,
          "signer": true
        }
      ],
      "args": [
        {
          "name": "targetBatch",
          "type": "u64"
        },
        {
          "name": "ringIndex",
          "type": "u8"
        },
        {
          "name": "slotId",
          "type": "u8"
        }
      ]
    },
    {
      "name": "clearBatch",
      "docs": [
        "Clear an expired batch, execute auction, compute clearing price, and allocate fills."
      ],
      "discriminator": [
        194,
        215,
        191,
        209,
        220,
        20,
        81,
        102
      ],
      "accounts": [
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "batch",
          "writable": true
        },
        {
          "name": "priceUpdate",
          "docs": [
            "Pyth PriceUpdateV2 account from Pyth Solana Receiver program."
          ]
        },
        {
          "name": "cranker",
          "docs": [
            "Permissionless cranker invoking clear_batch"
          ],
          "signer": true
        }
      ],
      "args": [
        {
          "name": "batchId",
          "type": "u64"
        },
        {
          "name": "ringIndex",
          "type": "u8"
        }
      ]
    },
    {
      "name": "createUser",
      "docs": [
        "Create a new per-user account for trading and collateral accounting."
      ],
      "discriminator": [
        108,
        227,
        130,
        130,
        252,
        109,
        75,
        218
      ],
      "accounts": [
        {
          "name": "user",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  115,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "owner",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "deposit",
      "docs": [
        "Deposit mock USDC collateral into the protocol vault."
      ],
      "discriminator": [
        242,
        35,
        198,
        137,
        82,
        225,
        242,
        182
      ],
      "accounts": [
        {
          "name": "market",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "user",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  115,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "userTokenAccount",
          "writable": true
        },
        {
          "name": "collateralVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  108,
                  108,
                  97,
                  116,
                  101,
                  114,
                  97,
                  108,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "owner",
          "signer": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "expireAndRelease",
      "docs": [
        "Voids a stale batch and clears users' pending lots/active_orders and releases margin."
      ],
      "discriminator": [
        248,
        225,
        139,
        167,
        18,
        51,
        93,
        51
      ],
      "accounts": [
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "batch",
          "writable": true
        },
        {
          "name": "caller",
          "docs": [
            "Permissionless cranker, keeper, or affected user invoking expire_and_release"
          ],
          "signer": true
        }
      ],
      "args": [
        {
          "name": "batchId",
          "type": "u64"
        },
        {
          "name": "ringIndex",
          "type": "u8"
        }
      ]
    },
    {
      "name": "faucet",
      "docs": [
        "Mint mock USDC to caller for testing on devnet / localnet (capped per call)."
      ],
      "discriminator": [
        0,
        98,
        59,
        30,
        144,
        142,
        113,
        12
      ],
      "accounts": [
        {
          "name": "quoteMint",
          "docs": [
            "Mock USDC mint."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  113,
                  117,
                  111,
                  116,
                  101,
                  95,
                  109,
                  105,
                  110,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "mintAuthority",
          "docs": [
            "PDA authority allowed to mint mock USDC."
          ],
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  105,
                  110,
                  116,
                  95,
                  97,
                  117,
                  116,
                  104,
                  111,
                  114,
                  105,
                  116,
                  121
                ]
              }
            ]
          }
        },
        {
          "name": "recipientTokenAccount",
          "docs": [
            "Token account receiving the newly minted tokens."
          ],
          "writable": true
        },
        {
          "name": "faucetRecord",
          "docs": [
            "PDA tracking last faucet claim time for rate limiting."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  102,
                  97,
                  117,
                  99,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "recipient"
              }
            ]
          }
        },
        {
          "name": "recipient",
          "writable": true,
          "signer": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "fundVault",
      "docs": [
        "Fund the Backstop Vault with mock USDC collateral."
      ],
      "discriminator": [
        26,
        33,
        207,
        242,
        119,
        108,
        134,
        73
      ],
      "accounts": [
        {
          "name": "market",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "vaultAuthority",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "vaultUser",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  115,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "vaultAuthority"
              }
            ]
          }
        },
        {
          "name": "funderTokenAccount",
          "writable": true
        },
        {
          "name": "collateralVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  108,
                  108,
                  97,
                  116,
                  101,
                  114,
                  97,
                  108,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "funder",
          "signer": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "initializeBatch",
      "docs": [
        "Initialize a zero-copy Batch account for a ring slot."
      ],
      "discriminator": [
        126,
        44,
        205,
        90,
        220,
        105,
        105,
        193
      ],
      "accounts": [
        {
          "name": "market",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "batch",
          "writable": true
        },
        {
          "name": "admin",
          "writable": true,
          "signer": true,
          "relations": [
            "market"
          ]
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "ringIndex",
          "type": "u8"
        },
        {
          "name": "batchId",
          "type": "u64"
        }
      ]
    },
    {
      "name": "initializeMarket",
      "docs": [
        "Initialize the global Market account, mock USDC mint, and collateral vault."
      ],
      "discriminator": [
        35,
        35,
        189,
        193,
        155,
        48,
        170,
        203
      ],
      "accounts": [
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "mintAuthority",
          "docs": [
            "PDA that serves as the mint authority for the mock USDC token."
          ],
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  105,
                  110,
                  116,
                  95,
                  97,
                  117,
                  116,
                  104,
                  111,
                  114,
                  105,
                  116,
                  121
                ]
              }
            ]
          }
        },
        {
          "name": "quoteMint",
          "docs": [
            "Mock USDC mint with 6 decimals (1 USDC = 1,000,000 micro-USDC)."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  113,
                  117,
                  111,
                  116,
                  101,
                  95,
                  109,
                  105,
                  110,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "collateralVault",
          "docs": [
            "PDA SPL token account holding all user collateral. Authority is the market PDA."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  108,
                  108,
                  97,
                  116,
                  101,
                  114,
                  97,
                  108,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "admin",
          "writable": true,
          "signer": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        },
        {
          "name": "rent",
          "address": "SysvarRent111111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "initializeMarketArgs"
            }
          }
        },
        {
          "name": "oracleFeedId",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "oracleAuthority",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "initializeVaultUser",
      "docs": [
        "Initialize the Backstop Vault UserAccount PDA owned by the vault authority PDA."
      ],
      "discriminator": [
        111,
        127,
        204,
        43,
        155,
        190,
        190,
        254
      ],
      "accounts": [
        {
          "name": "market",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "vaultAuthority",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "vaultUser",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  115,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "vaultAuthority"
              }
            ]
          }
        },
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "liquidate",
      "docs": [
        "Liquidate an undercollateralized user position directly against the Backstop Vault."
      ],
      "discriminator": [
        223,
        179,
        226,
        125,
        48,
        46,
        39,
        74
      ],
      "accounts": [
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "vaultAuthority",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "vaultUser",
          "docs": [
            "The Backstop Vault's UserAccount PDA that absorbs the liquidated position (spec §10.4)."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  115,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "vaultAuthority"
              }
            ]
          }
        },
        {
          "name": "user",
          "docs": [
            "The undercollateralized user account being liquidated."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  115,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "liquidatee"
              }
            ]
          }
        },
        {
          "name": "liquidatee"
        },
        {
          "name": "priceUpdate",
          "docs": [
            "Pyth PriceUpdateV2 account from Pyth Solana Receiver program."
          ]
        },
        {
          "name": "liquidator",
          "docs": [
            "Permissionless caller / liquidator / keeper triggering the liquidation."
          ],
          "signer": true
        }
      ],
      "args": []
    },
    {
      "name": "placeOrder",
      "docs": [
        "Place or replace (upsert) an order targeting a future or current batch."
      ],
      "discriminator": [
        51,
        194,
        155,
        175,
        109,
        130,
        96,
        106
      ],
      "accounts": [
        {
          "name": "market",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "batch",
          "writable": true
        },
        {
          "name": "user",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  115,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "owner",
          "writable": true,
          "signer": true
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "placeOrderArgs"
            }
          }
        }
      ]
    },
    {
      "name": "postPrice",
      "docs": [
        "Authority-only price post instruction for Authority Oracle mode."
      ],
      "discriminator": [
        130,
        245,
        138,
        141,
        114,
        50,
        13,
        48
      ],
      "accounts": [
        {
          "name": "market",
          "writable": true
        },
        {
          "name": "priceUpdate",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  111,
                  114,
                  97,
                  99,
                  108,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "market"
              }
            ]
          }
        },
        {
          "name": "authority",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "price",
          "type": "u64"
        },
        {
          "name": "conf",
          "type": "u64"
        },
        {
          "name": "publishTime",
          "type": "i64"
        }
      ]
    },
    {
      "name": "settleUsers",
      "docs": [
        "Settle users for a cleared or void batch in pages."
      ],
      "discriminator": [
        125,
        30,
        171,
        102,
        44,
        45,
        86,
        25
      ],
      "accounts": [
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "batch",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "batchId",
          "type": "u64"
        },
        {
          "name": "ringIndex",
          "type": "u8"
        }
      ]
    },
    {
      "name": "updateMarketParams",
      "docs": [
        "Admin updates tunable market parameters."
      ],
      "discriminator": [
        70,
        117,
        202,
        191,
        205,
        174,
        92,
        82
      ],
      "accounts": [
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "market"
          ]
        }
      ],
      "args": [
        {
          "name": "newParams",
          "type": {
            "defined": {
              "name": "initializeMarketArgs"
            }
          }
        }
      ]
    },
    {
      "name": "updateVaultParams",
      "docs": [
        "Admin updates Backstop Vault parameters."
      ],
      "discriminator": [
        70,
        157,
        73,
        56,
        190,
        227,
        31,
        133
      ],
      "accounts": [
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "market"
          ]
        }
      ],
      "args": [
        {
          "name": "newParams",
          "type": {
            "defined": {
              "name": "updateVaultParamsArgs"
            }
          }
        }
      ]
    },
    {
      "name": "vaultQuote",
      "docs": [
        "Permissionlessly place the Backstop Vault ladder quotes for a future batch."
      ],
      "discriminator": [
        81,
        100,
        197,
        152,
        9,
        82,
        51,
        81
      ],
      "accounts": [
        {
          "name": "market",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "batch",
          "writable": true
        },
        {
          "name": "vaultAuthority",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "vaultUser",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  115,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "vaultAuthority"
              }
            ]
          }
        },
        {
          "name": "priceUpdate",
          "docs": [
            "Pyth PriceUpdateV2 account from Pyth Solana Receiver program."
          ]
        },
        {
          "name": "cranker",
          "signer": true
        }
      ],
      "args": [
        {
          "name": "params",
          "type": {
            "defined": {
              "name": "vaultQuoteParams"
            }
          }
        }
      ]
    },
    {
      "name": "withdraw",
      "docs": [
        "Withdraw mock USDC collateral from the protocol vault (flat position rule)."
      ],
      "discriminator": [
        183,
        18,
        70,
        156,
        148,
        109,
        161,
        34
      ],
      "accounts": [
        {
          "name": "market",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "user",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  115,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "userTokenAccount",
          "writable": true
        },
        {
          "name": "collateralVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  108,
                  108,
                  97,
                  116,
                  101,
                  114,
                  97,
                  108,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "owner",
          "signer": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    }
  ],
  "accounts": [
    {
      "name": "authorityPriceUpdate",
      "discriminator": [
        51,
        50,
        106,
        101,
        70,
        168,
        210,
        172
      ]
    },
    {
      "name": "batch",
      "discriminator": [
        156,
        194,
        70,
        44,
        22,
        88,
        137,
        44
      ]
    },
    {
      "name": "faucetRecord",
      "discriminator": [
        181,
        214,
        230,
        141,
        21,
        65,
        171,
        108
      ]
    },
    {
      "name": "market",
      "discriminator": [
        219,
        190,
        213,
        55,
        0,
        227,
        198,
        154
      ]
    },
    {
      "name": "userAccount",
      "discriminator": [
        211,
        33,
        136,
        16,
        186,
        110,
        242,
        127
      ]
    }
  ],
  "events": [
    {
      "name": "batchCleared",
      "discriminator": [
        8,
        207,
        38,
        149,
        136,
        1,
        85,
        160
      ]
    },
    {
      "name": "batchVoided",
      "discriminator": [
        41,
        216,
        67,
        18,
        157,
        182,
        74,
        155
      ]
    },
    {
      "name": "fundingAccrued",
      "discriminator": [
        245,
        38,
        158,
        236,
        129,
        195,
        123,
        235
      ]
    },
    {
      "name": "marketParamsUpdated",
      "discriminator": [
        88,
        163,
        120,
        117,
        160,
        118,
        99,
        60
      ]
    },
    {
      "name": "orderCancelled",
      "discriminator": [
        108,
        56,
        128,
        68,
        168,
        113,
        168,
        239
      ]
    },
    {
      "name": "orderPlaced",
      "discriminator": [
        96,
        130,
        204,
        234,
        169,
        219,
        216,
        227
      ]
    },
    {
      "name": "positionLiquidated",
      "discriminator": [
        40,
        107,
        90,
        214,
        96,
        30,
        61,
        128
      ]
    },
    {
      "name": "userSettled",
      "discriminator": [
        59,
        168,
        210,
        46,
        37,
        155,
        138,
        136
      ]
    },
    {
      "name": "vaultParamsUpdated",
      "discriminator": [
        73,
        89,
        143,
        32,
        156,
        92,
        183,
        37
      ]
    },
    {
      "name": "vaultQuoteSkipped",
      "discriminator": [
        241,
        160,
        232,
        58,
        155,
        109,
        176,
        222
      ]
    },
    {
      "name": "vaultQuoted",
      "discriminator": [
        34,
        96,
        211,
        251,
        217,
        20,
        195,
        160
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "unauthorized",
      "msg": "unauthorized"
    },
    {
      "code": 6001,
      "name": "zeroAmount",
      "msg": "Amount must be greater than zero"
    },
    {
      "code": 6002,
      "name": "faucetCapExceeded",
      "msg": "Faucet limit exceeded"
    },
    {
      "code": 6003,
      "name": "faucetCooldownActive",
      "msg": "Faucet claim cooldown active"
    },
    {
      "code": 6004,
      "name": "hasPendingOrders",
      "msg": "Cannot withdraw with pending orders"
    },
    {
      "code": 6005,
      "name": "positionNotFlat",
      "msg": "Position must be flat to withdraw"
    },
    {
      "code": 6006,
      "name": "insufficientCollateral",
      "msg": "Insufficient collateral"
    },
    {
      "code": 6007,
      "name": "mathOverflow",
      "msg": "Arithmetic overflow"
    },
    {
      "code": 6008,
      "name": "ringSlotBusy",
      "msg": "Ring slot is busy with an unsettled batch"
    },
    {
      "code": 6009,
      "name": "batchClosed",
      "msg": "Batch has already closed"
    },
    {
      "code": 6010,
      "name": "batchNotOpen",
      "msg": "Batch is not open"
    },
    {
      "code": 6011,
      "name": "batchInPast",
      "msg": "Target batch is in the past"
    },
    {
      "code": 6012,
      "name": "batchTooFarAhead",
      "msg": "Target batch is beyond lookahead window"
    },
    {
      "code": 6013,
      "name": "batchFull",
      "msg": "Batch order buffer is full"
    },
    {
      "code": 6014,
      "name": "invalidSlotId",
      "msg": "Invalid order slot id"
    },
    {
      "code": 6015,
      "name": "invalidTick",
      "msg": "Invalid tick index"
    },
    {
      "code": 6016,
      "name": "invalidSide",
      "msg": "Invalid order side"
    },
    {
      "code": 6017,
      "name": "orderNotFound",
      "msg": "Order not found"
    },
    {
      "code": 6018,
      "name": "orderTooSmall",
      "msg": "Order quantity below minimum lots"
    },
    {
      "code": 6019,
      "name": "orderNotionalTooSmall",
      "msg": "Order notional below minimum"
    },
    {
      "code": 6020,
      "name": "insufficientMargin",
      "msg": "Insufficient margin"
    },
    {
      "code": 6021,
      "name": "batchNotCleared",
      "msg": "Batch is not cleared or void"
    },
    {
      "code": 6022,
      "name": "batchAlreadySettled",
      "msg": "Batch is already settled"
    },
    {
      "code": 6023,
      "name": "batchIdMismatch",
      "msg": "Batch ID mismatch"
    },
    {
      "code": 6024,
      "name": "batchNotNextInSequence",
      "msg": "Batch is not the next batch in sequence to clear"
    },
    {
      "code": 6025,
      "name": "duplicateUserAccount",
      "msg": "Duplicate user account in settlement"
    },
    {
      "code": 6026,
      "name": "oracleStale",
      "msg": "Oracle price is stale"
    },
    {
      "code": 6027,
      "name": "oraclePostedBeforeClose",
      "msg": "Oracle update posted before batch close"
    },
    {
      "code": 6028,
      "name": "oraclePostedAfterWindow",
      "msg": "Oracle update posted after clear window"
    },
    {
      "code": 6029,
      "name": "oracleConfidenceTooWide",
      "msg": "Oracle confidence interval is too wide"
    },
    {
      "code": 6030,
      "name": "notLiquidatable",
      "msg": "Position is not liquidatable"
    },
    {
      "code": 6031,
      "name": "positionFlat",
      "msg": "Position is flat"
    },
    {
      "code": 6032,
      "name": "selfLiquidation",
      "msg": "Cannot liquidate vault against itself"
    },
    {
      "code": 6033,
      "name": "reduceOnlyExceedsPosition",
      "msg": "Reduce-only order exceeds current opposite position"
    },
    {
      "code": 6034,
      "name": "batchNotStale",
      "msg": "Batch is not stale yet"
    },
    {
      "code": 6035,
      "name": "cannotExpireClearedBatch",
      "msg": "Cannot expire a cleared batch with matched trades"
    },
    {
      "code": 6036,
      "name": "invalidUserAccount",
      "msg": "User account does not match any unsettled order in batch"
    },
    {
      "code": 6037,
      "name": "invalidOracleAccount",
      "msg": "Invalid Pyth oracle account"
    },
    {
      "code": 6038,
      "name": "oracleFeedMismatch",
      "msg": "Pyth oracle feed id mismatch"
    },
    {
      "code": 6039,
      "name": "oracleVerificationFailed",
      "msg": "Pyth oracle price update not fully verified"
    },
    {
      "code": 6040,
      "name": "invalidOraclePrice",
      "msg": "Invalid oracle price"
    },
    {
      "code": 6041,
      "name": "invalidMarketParameter",
      "msg": "Invalid market parameter"
    },
    {
      "code": 6042,
      "name": "invalidVaultParameter",
      "msg": "Invalid vault parameter"
    },
    {
      "code": 6043,
      "name": "oracleConfidenceTooLow",
      "msg": "Oracle confidence must be greater than zero"
    },
    {
      "code": 6044,
      "name": "oraclePriceJumpTooLarge",
      "msg": "Oracle price jump exceeds maximum allowed move"
    },
    {
      "code": 6045,
      "name": "vaultCapacityExhausted",
      "msg": "Backstop vault inventory capacity exhausted"
    },
    {
      "code": 6046,
      "name": "positionLiquidating",
      "msg": "Account is locked in liquidation quarantine"
    },
    {
      "code": 6047,
      "name": "invalidAdlCounterparty",
      "msg": "ADL counterparty position must be in the opposing direction and profitable"
    },
    {
      "code": 6048,
      "name": "accountNotInitialized",
      "msg": "Account is uninitialized or invalid discriminator"
    }
  ],
  "types": [
    {
      "name": "authorityPriceUpdate",
      "docs": [
        "On-chain Authority oracle price update account layout."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "price",
            "type": "u64"
          },
          {
            "name": "conf",
            "type": "u64"
          },
          {
            "name": "publishTime",
            "type": "i64"
          },
          {
            "name": "publishSlot",
            "type": "u64"
          },
          {
            "name": "lastAnchorUpdateSlot",
            "type": "u64"
          },
          {
            "name": "postedSlot",
            "type": "u64"
          },
          {
            "name": "anchorPrice",
            "type": "u64"
          },
          {
            "name": "velocityAccumulatorBps",
            "type": "u64"
          },
          {
            "name": "velocityWindowStartSlot",
            "type": "u64"
          },
          {
            "name": "velocityWindowStartTime",
            "type": "i64"
          },
          {
            "name": "velocityWindowStartPrice",
            "type": "u64"
          },
          {
            "name": "reserved",
            "type": {
              "array": [
                "u8",
                8
              ]
            }
          }
        ]
      }
    },
    {
      "name": "batch",
      "docs": [
        "Batch account (PDA seed `[b\"batch\", ring_index]`, zero-copy).",
        "",
        "Contains the tick aggregates, clearing results, and up to `MAX_ORDERS` orders.",
        "Size budget: 128 orders × 64 B + 2 × 101 × 8 B + header ≈ 9,936 B ≤ 10,240 B."
      ],
      "serialization": "bytemuck",
      "repr": {
        "kind": "c"
      },
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "batchId",
            "docs": [
              "Batch sequence number."
            ],
            "type": "u64"
          },
          {
            "name": "status",
            "docs": [
              "Current state from `BatchStatus`."
            ],
            "type": "u8"
          },
          {
            "name": "pad0",
            "type": {
              "array": [
                "u8",
                7
              ]
            }
          },
          {
            "name": "numOrders",
            "docs": [
              "Number of orders placed in this batch."
            ],
            "type": "u16"
          },
          {
            "name": "settledOrders",
            "docs": [
              "Number of orders that have been settled."
            ],
            "type": "u16"
          },
          {
            "name": "clearingTick",
            "docs": [
              "Clearing tick index (i*), set by `clear_batch`."
            ],
            "type": "u16"
          },
          {
            "name": "pad1",
            "type": {
              "array": [
                "u8",
                2
              ]
            }
          },
          {
            "name": "oraclePrice",
            "docs": [
              "Oracle price at clear time (micro-USDC per SOL)."
            ],
            "type": "u64"
          },
          {
            "name": "oracleConf",
            "docs": [
              "Oracle confidence at clear time (micro-USDC)."
            ],
            "type": "u64"
          },
          {
            "name": "oraclePostedSlot",
            "docs": [
              "Slot in which the oracle update was posted."
            ],
            "type": "u64"
          },
          {
            "name": "clearingPrice",
            "docs": [
              "Uniform clearing price (micro-USDC per SOL, multiple of price_tick)."
            ],
            "type": "u64"
          },
          {
            "name": "matchedLots",
            "docs": [
              "Total matched lots (Q*)."
            ],
            "type": "u64"
          },
          {
            "name": "bidMarginalTick",
            "docs": [
              "Buy-side marginal tick index (t_b)."
            ],
            "type": "u16"
          },
          {
            "name": "pad2",
            "type": {
              "array": [
                "u8",
                6
              ]
            }
          },
          {
            "name": "bidMarginalAlloc",
            "docs": [
              "Buy-side lots allocated at marginal tick (M_b)."
            ],
            "type": "u64"
          },
          {
            "name": "bidMarginalTotal",
            "docs": [
              "Total buy lots at marginal tick (T_b = bid_qty[t_b])."
            ],
            "type": "u64"
          },
          {
            "name": "askMarginalTick",
            "docs": [
              "Sell-side marginal tick index (t_a)."
            ],
            "type": "u16"
          },
          {
            "name": "pad3",
            "type": {
              "array": [
                "u8",
                6
              ]
            }
          },
          {
            "name": "askMarginalAlloc",
            "docs": [
              "Sell-side lots allocated at marginal tick (M_a)."
            ],
            "type": "u64"
          },
          {
            "name": "askMarginalTotal",
            "docs": [
              "Total sell lots at marginal tick (T_a = ask_qty[t_a])."
            ],
            "type": "u64"
          },
          {
            "name": "bidQty",
            "docs": [
              "Aggregate buy lots at each tick (updated by place/cancel)."
            ],
            "type": {
              "array": [
                "u64",
                101
              ]
            }
          },
          {
            "name": "askQty",
            "docs": [
              "Aggregate sell lots at each tick (updated by place/cancel)."
            ],
            "type": {
              "array": [
                "u64",
                101
              ]
            }
          },
          {
            "name": "orders",
            "docs": [
              "Order buffer, indexed by insertion order."
            ],
            "type": {
              "array": [
                {
                  "defined": {
                    "name": "order"
                  }
                },
                128
              ]
            }
          }
        ]
      }
    },
    {
      "name": "batchCleared",
      "docs": [
        "Emitted when a batch is cleared through on-chain auction."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "batchId",
            "type": "u64"
          },
          {
            "name": "clearingPrice",
            "type": "u64"
          },
          {
            "name": "offsetBps",
            "type": "i32"
          },
          {
            "name": "matchedLots",
            "type": "u64"
          },
          {
            "name": "oraclePrice",
            "type": "u64"
          },
          {
            "name": "oracleConf",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "batchVoided",
      "docs": [
        "Emitted when a batch is marked VOID (e.g. stale oracle or delay)."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "batchId",
            "type": "u64"
          },
          {
            "name": "reason",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "faucetRecord",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "lastClaimTime",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "fundingAccrued",
      "docs": [
        "Emitted when funding accrues to the global market funding index upon batch clearance."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "batchId",
            "type": "u64"
          },
          {
            "name": "slot",
            "type": "u64"
          },
          {
            "name": "clearingPrice",
            "type": "u64"
          },
          {
            "name": "oraclePrice",
            "type": "u64"
          },
          {
            "name": "offsetBps",
            "type": "i16"
          },
          {
            "name": "fundingRateBps",
            "type": "i16"
          },
          {
            "name": "fundingIndex",
            "type": "i128"
          },
          {
            "name": "accrualAmount",
            "type": "i128"
          }
        ]
      }
    },
    {
      "name": "initializeMarketArgs",
      "docs": [
        "Instruction arguments for initializing market parameters."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "baseLot",
            "type": "u64"
          },
          {
            "name": "priceTick",
            "type": "u64"
          },
          {
            "name": "minOrderLots",
            "type": "u64"
          },
          {
            "name": "minOrderNotional",
            "type": "u64"
          },
          {
            "name": "fundingPeriodSlots",
            "type": "u32"
          },
          {
            "name": "batchSlots",
            "type": "u16"
          },
          {
            "name": "lookahead",
            "type": "u16"
          },
          {
            "name": "kTicks",
            "type": "u16"
          },
          {
            "name": "tickBps",
            "type": "u16"
          },
          {
            "name": "imrBps",
            "type": "u16"
          },
          {
            "name": "mmrBps",
            "type": "u16"
          },
          {
            "name": "feeBps",
            "type": "u16"
          },
          {
            "name": "liqPenaltyBps",
            "type": "u16"
          },
          {
            "name": "maxOracleAgeSecs",
            "type": "u16"
          },
          {
            "name": "maxConfBps",
            "type": "u16"
          },
          {
            "name": "maxClearDelaySlots",
            "type": "u16"
          },
          {
            "name": "maxOrdersPerBatch",
            "type": "u16"
          },
          {
            "name": "fundingCapBps",
            "type": "u16"
          }
        ]
      }
    },
    {
      "name": "market",
      "docs": [
        "Global market configuration account (PDA seed `[b\"market\"]`).",
        "",
        "One per market. Contains admin keys, oracle config, funding state,",
        "and fee/insurance pools. Zero-copy for efficient on-chain access.",
        "",
        "Field ordering: i128 fields first (16-byte aligned), then Pubkeys (32B)",
        "and u64 fields. Avoids implicit padding under `#[repr(C)]`."
      ],
      "serialization": "bytemuck",
      "repr": {
        "kind": "c"
      },
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "fundingIndex",
            "docs": [
              "Cumulative funding index, fixed-point with F_SCALE = 10^9."
            ],
            "type": "i128"
          },
          {
            "name": "admin",
            "docs": [
              "Admin authority (devnet only; can update params and fund vault)."
            ],
            "type": "pubkey"
          },
          {
            "name": "oracleAuthority",
            "docs": [
              "Dedicated oracle authority for posting prices in Authority Oracle mode."
            ],
            "type": "pubkey"
          },
          {
            "name": "quoteMint",
            "docs": [
              "Mock USDC mint address."
            ],
            "type": "pubkey"
          },
          {
            "name": "collateralVault",
            "docs": [
              "SPL token account holding all user collateral."
            ],
            "type": "pubkey"
          },
          {
            "name": "oracleFeedId",
            "docs": [
              "Pyth SOL/USD feed id (32 bytes, verified on-chain)."
            ],
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "params",
            "docs": [
              "All tunable market parameters (inline struct)."
            ],
            "type": {
              "defined": {
                "name": "marketParams"
              }
            }
          },
          {
            "name": "startSlot",
            "docs": [
              "Slot at which batch counting begins; `batch_id = (slot - start_slot) / N`."
            ],
            "type": "u64"
          },
          {
            "name": "nextBatchToClear",
            "docs": [
              "Next batch_id that needs clearing (monotonic pointer)."
            ],
            "type": "u64"
          },
          {
            "name": "lastOraclePrice",
            "docs": [
              "Last observed oracle price (for display and coarse checks)."
            ],
            "type": "u64"
          },
          {
            "name": "lastOracleSlot",
            "docs": [
              "Slot at which last_oracle_price was cleared/observed."
            ],
            "type": "u64"
          },
          {
            "name": "openInterestLots",
            "docs": [
              "Sum of all long positions in lots (= sum of all short positions)."
            ],
            "type": "u64"
          },
          {
            "name": "feePool",
            "docs": [
              "Accrued trading fees in micro-USDC."
            ],
            "type": "u64"
          },
          {
            "name": "insuranceFund",
            "docs": [
              "Accrued insurance fund in micro-USDC."
            ],
            "type": "u64"
          },
          {
            "name": "badDebt",
            "docs": [
              "Cumulative bad debt in micro-USDC not covered by insurance fund."
            ],
            "type": "u64"
          },
          {
            "name": "vaultParams",
            "docs": [
              "Backstop vault parameters (inline struct, 48 bytes)."
            ],
            "type": {
              "defined": {
                "name": "vaultParams"
              }
            }
          },
          {
            "name": "bump",
            "docs": [
              "PDA bump for the market account."
            ],
            "type": "u8"
          },
          {
            "name": "padBump",
            "docs": [
              "Padding to align to 8-byte boundary."
            ],
            "type": {
              "array": [
                "u8",
                7
              ]
            }
          },
          {
            "name": "lastOracleTimestamp",
            "docs": [
              "Wall-clock Unix timestamp (seconds) of the last oracle update."
            ],
            "type": "i64"
          },
          {
            "name": "reserved",
            "docs": [
              "Reserved space for future fields without reallocation."
            ],
            "type": {
              "array": [
                "u8",
                16
              ]
            }
          }
        ]
      }
    },
    {
      "name": "marketParams",
      "docs": [
        "Market parameters stored inline in the Market account.",
        "All defaults are from `02-MECHANISM_SPEC.md` §1, §9 and `01-ARCHITECTURE.md` §5.1."
      ],
      "serialization": "bytemuck",
      "repr": {
        "kind": "c"
      },
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "baseLot",
            "docs": [
              "Base lot size in lamports (default 1000 = 0.001 SOL)."
            ],
            "type": "u64"
          },
          {
            "name": "priceTick",
            "docs": [
              "Price granularity in micro-USDC (default 1000 = $0.001)."
            ],
            "type": "u64"
          },
          {
            "name": "minOrderLots",
            "docs": [
              "Minimum order size in lots (default 10)."
            ],
            "type": "u64"
          },
          {
            "name": "minOrderNotional",
            "docs": [
              "Minimum order notional in micro-USDC (default 10_000_000 = $10)."
            ],
            "type": "u64"
          },
          {
            "name": "fundingPeriodSlots",
            "docs": [
              "Funding period length in slots (default 72000 ≈ 8 hours)."
            ],
            "type": "u32"
          },
          {
            "name": "batchSlots",
            "docs": [
              "Slots per batch (default 2)."
            ],
            "type": "u16"
          },
          {
            "name": "lookahead",
            "docs": [
              "Lookahead: how many future batches an order may target (default 3)."
            ],
            "type": "u16"
          },
          {
            "name": "kTicks",
            "docs": [
              "Number of price ticks in the grid (default 101, must be odd)."
            ],
            "type": "u16"
          },
          {
            "name": "tickBps",
            "docs": [
              "Basis points per tick (default 1)."
            ],
            "type": "u16"
          },
          {
            "name": "imrBps",
            "docs": [
              "Initial margin requirement in bps (default 1000 = 10%)."
            ],
            "type": "u16"
          },
          {
            "name": "mmrBps",
            "docs": [
              "Maintenance margin requirement in bps (default 500 = 5%)."
            ],
            "type": "u16"
          },
          {
            "name": "feeBps",
            "docs": [
              "Trading fee in bps on filled notional (default 5)."
            ],
            "type": "u16"
          },
          {
            "name": "liqPenaltyBps",
            "docs": [
              "Liquidation penalty in bps (default 100)."
            ],
            "type": "u16"
          },
          {
            "name": "maxOracleAgeSecs",
            "docs": [
              "Max oracle age in seconds before rejection (default 10)."
            ],
            "type": "u16"
          },
          {
            "name": "maxConfBps",
            "docs": [
              "Max oracle confidence / price ratio in bps (default 20)."
            ],
            "type": "u16"
          },
          {
            "name": "maxClearDelaySlots",
            "docs": [
              "Max slots after batch close before VOID (default 4)."
            ],
            "type": "u16"
          },
          {
            "name": "maxOrdersPerBatch",
            "docs": [
              "Max orders allowed per batch (default 128)."
            ],
            "type": "u16"
          },
          {
            "name": "fundingCapBps",
            "docs": [
              "Funding rate cap in bps (default 50)."
            ],
            "type": "u16"
          },
          {
            "name": "pad0",
            "docs": [
              "Padding for 8-byte alignment (offset 62 -> 64)."
            ],
            "type": {
              "array": [
                "u8",
                2
              ]
            }
          }
        ]
      }
    },
    {
      "name": "marketParamsUpdated",
      "docs": [
        "Emitted when market risk parameters are updated by governance."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "slot",
            "type": "u64"
          },
          {
            "name": "oldParams",
            "type": {
              "defined": {
                "name": "marketParams"
              }
            }
          },
          {
            "name": "newParams",
            "type": {
              "defined": {
                "name": "marketParams"
              }
            }
          }
        ]
      }
    },
    {
      "name": "order",
      "docs": [
        "Individual order within a Batch (64 bytes, zero-copy).",
        "",
        "Layout: `user_pda(32) + lots(8) + filled_lots(8) + tick(2) + side(1) +",
        "slot_id(1) + status(1) + flags(1) + _padding(10) = 64`."
      ],
      "serialization": "bytemuck",
      "repr": {
        "kind": "c"
      },
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "userPda",
            "docs": [
              "PDA of the user who placed this order."
            ],
            "type": "pubkey"
          },
          {
            "name": "lots",
            "docs": [
              "Requested lot quantity."
            ],
            "type": "u64"
          },
          {
            "name": "filledLots",
            "docs": [
              "Lots filled during clearing (set at settlement)."
            ],
            "type": "u64"
          },
          {
            "name": "tick",
            "docs": [
              "Limit tick index in `[0, K-1]`."
            ],
            "type": "u16"
          },
          {
            "name": "side",
            "docs": [
              "Side: `OrderSide::BUY` or `OrderSide::SELL`."
            ],
            "type": "u8"
          },
          {
            "name": "slotId",
            "docs": [
              "User's slot index `[0, 8)` for this batch."
            ],
            "type": "u8"
          },
          {
            "name": "status",
            "docs": [
              "Lifecycle status from `OrderStatus`."
            ],
            "type": "u8"
          },
          {
            "name": "flags",
            "docs": [
              "Bit flags from `OrderFlags`."
            ],
            "type": "u8"
          },
          {
            "name": "padding",
            "docs": [
              "Padding to 64 bytes."
            ],
            "type": {
              "array": [
                "u8",
                10
              ]
            }
          }
        ]
      }
    },
    {
      "name": "orderCancelled",
      "docs": [
        "Emitted when an order is cancelled from a batch buffer."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "user",
            "type": "pubkey"
          },
          {
            "name": "batchId",
            "type": "u64"
          },
          {
            "name": "slotId",
            "type": "u8"
          },
          {
            "name": "lots",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "orderPlaced",
      "docs": [
        "Emitted when an order is placed into a batch buffer."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "user",
            "type": "pubkey"
          },
          {
            "name": "batchId",
            "type": "u64"
          },
          {
            "name": "slotId",
            "type": "u8"
          },
          {
            "name": "side",
            "type": "u8"
          },
          {
            "name": "tick",
            "type": "u16"
          },
          {
            "name": "lots",
            "type": "u64"
          },
          {
            "name": "flags",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "placeOrderArgs",
      "docs": [
        "Arguments for placing or replacing an order."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "targetBatch",
            "type": "u64"
          },
          {
            "name": "ringIndex",
            "type": "u8"
          },
          {
            "name": "slotId",
            "type": "u8"
          },
          {
            "name": "side",
            "type": "u8"
          },
          {
            "name": "tick",
            "type": "u16"
          },
          {
            "name": "lots",
            "type": "u64"
          },
          {
            "name": "flags",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "positionLiquidated",
      "docs": [
        "Emitted when an undercollateralized user position is liquidated."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "liquidatee",
            "type": "pubkey"
          },
          {
            "name": "liquidator",
            "type": "pubkey"
          },
          {
            "name": "batchId",
            "type": "u64"
          },
          {
            "name": "oraclePrice",
            "type": "u64"
          },
          {
            "name": "baseLots",
            "type": "i64"
          },
          {
            "name": "notional",
            "type": "u64"
          },
          {
            "name": "penalty",
            "type": "u64"
          },
          {
            "name": "insuranceCovered",
            "type": "u64"
          },
          {
            "name": "badDebt",
            "type": "u64"
          },
          {
            "name": "userRemainingCollateral",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "updateVaultParamsArgs",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "quoteOffsetBps",
            "type": {
              "array": [
                "u16",
                3
              ]
            }
          },
          {
            "name": "quoteLots",
            "type": {
              "array": [
                "u64",
                3
              ]
            }
          },
          {
            "name": "maxInventoryLots",
            "type": "u64"
          },
          {
            "name": "skewBps",
            "type": "u16"
          },
          {
            "name": "maxConfBps",
            "type": "u16"
          },
          {
            "name": "isActive",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "userAccount",
      "docs": [
        "Per-user account (PDA seed `[b\"user\", owner.key()]`).",
        "",
        "Tracks collateral, positions, funding state, and pending order counts.",
        "One account per user across all batches. Zero-copy for efficient settlement.",
        "",
        "Field ordering: i128 fields first (16-byte aligned), then Pubkeys (32B)",
        "and u64/i64 (8-byte), then smaller fields at the end. Explicit padding",
        "ensures no compiler-generated padding bytes exist."
      ],
      "serialization": "bytemuck",
      "repr": {
        "kind": "c"
      },
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "quotePosition",
            "docs": [
              "Quote-ledger position in signed micro-USDC (spec §7).",
              "`Σ(collateral + quote_position)` is conserved across all users (I-1)."
            ],
            "type": "i128"
          },
          {
            "name": "fundingSnapshot",
            "docs": [
              "Last funding index value applied to this user."
            ],
            "type": "i128"
          },
          {
            "name": "owner",
            "docs": [
              "Wallet that owns this account."
            ],
            "type": "pubkey"
          },
          {
            "name": "collateral",
            "docs": [
              "Deposited collateral in micro-USDC. Adjusted by fees, realized PnL folds.",
              "Can go negative only via bad debt (I-1)."
            ],
            "type": "i64"
          },
          {
            "name": "basePosition",
            "docs": [
              "Net position in signed lots. Positive = long, negative = short."
            ],
            "type": "i64"
          },
          {
            "name": "pendingBuyLots",
            "docs": [
              "Sum of buy lots in unsettled orders (for worst-case margin)."
            ],
            "type": "u64"
          },
          {
            "name": "pendingSellLots",
            "docs": [
              "Sum of sell lots in unsettled orders (for worst-case margin)."
            ],
            "type": "u64"
          },
          {
            "name": "activeOrders",
            "docs": [
              "Count of active orders across all open batches."
            ],
            "type": "u8"
          },
          {
            "name": "flags",
            "docs": [
              "Bit flags (e.g., LIQUIDATING)."
            ],
            "type": "u8"
          },
          {
            "name": "pad",
            "docs": [
              "Padding to 8-byte boundary."
            ],
            "type": {
              "array": [
                "u8",
                6
              ]
            }
          },
          {
            "name": "reserved",
            "docs": [
              "Reserved space for future fields."
            ],
            "type": {
              "array": [
                "u8",
                64
              ]
            }
          },
          {
            "name": "pad2",
            "docs": [
              "Padding to 16-byte alignment boundary (offset 168 -> 176)."
            ],
            "type": {
              "array": [
                "u8",
                8
              ]
            }
          }
        ]
      }
    },
    {
      "name": "userSettled",
      "docs": [
        "Emitted when a user's fills, funding, and fees are settled for a batch."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "user",
            "type": "pubkey"
          },
          {
            "name": "batchId",
            "type": "u64"
          },
          {
            "name": "fillLots",
            "type": "u64"
          },
          {
            "name": "fee",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "vaultParams",
      "docs": [
        "On-chain parameters for the Backstop Vault demo liquidity engine (architecture §9)."
      ],
      "serialization": "bytemuck",
      "repr": {
        "kind": "c"
      },
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "quoteOffsetBps",
            "docs": [
              "Rung offsets in basis points relative to oracle (default [3, 6, 10])."
            ],
            "type": {
              "array": [
                "u16",
                3
              ]
            }
          },
          {
            "name": "pad0",
            "docs": [
              "Padding for 8-byte alignment."
            ],
            "type": {
              "array": [
                "u8",
                2
              ]
            }
          },
          {
            "name": "quoteLots",
            "docs": [
              "Lot sizes for each rung (default [10, 20, 30])."
            ],
            "type": {
              "array": [
                "u64",
                3
              ]
            }
          },
          {
            "name": "maxInventoryLots",
            "docs": [
              "Maximum allowed position in lots before quoting stops (default 1000)."
            ],
            "type": "u64"
          },
          {
            "name": "skewBps",
            "docs": [
              "Max inventory skew in basis points (default 5)."
            ],
            "type": "u16"
          },
          {
            "name": "maxConfBps",
            "docs": [
              "Max oracle confidence in bps before quoting halts (default 15)."
            ],
            "type": "u16"
          },
          {
            "name": "isActive",
            "docs": [
              "Active flag (1 = active, 0 = paused)."
            ],
            "type": "u8"
          },
          {
            "name": "pad1",
            "docs": [
              "Padding to 8-byte boundary."
            ],
            "type": {
              "array": [
                "u8",
                3
              ]
            }
          }
        ]
      }
    },
    {
      "name": "vaultParamsUpdated",
      "docs": [
        "Emitted when Backstop Vault parameters are updated by governance."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "slot",
            "type": "u64"
          },
          {
            "name": "oldParams",
            "type": {
              "defined": {
                "name": "vaultParams"
              }
            }
          },
          {
            "name": "newParams",
            "type": {
              "defined": {
                "name": "vaultParams"
              }
            }
          }
        ]
      }
    },
    {
      "name": "vaultQuoteParams",
      "docs": [
        "Parameters for placing the Backstop Vault ladder into a target batch."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "targetBatch",
            "type": "u64"
          },
          {
            "name": "ringIndex",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "vaultQuoteSkipped",
      "docs": [
        "Emitted when the Backstop Vault skips quoting due to an on-chain guard."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "targetBatch",
            "type": "u64"
          },
          {
            "name": "ringIndex",
            "type": "u8"
          },
          {
            "name": "reason",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "vaultQuoted",
      "docs": [
        "Emitted when the Backstop Vault successfully quotes into a batch."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "targetBatch",
            "type": "u64"
          },
          {
            "name": "ringIndex",
            "type": "u8"
          },
          {
            "name": "inventory",
            "type": "i64"
          },
          {
            "name": "shiftBps",
            "type": "i64"
          },
          {
            "name": "ordersPlaced",
            "type": "u8"
          }
        ]
      }
    }
  ]
};
