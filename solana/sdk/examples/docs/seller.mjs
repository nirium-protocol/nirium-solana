// An API that charges one cent. Run: node seller.mjs <seller address>
import express from "express";
import { x402Serve, DEVNET } from "nirium-solana";

const app = express();
app.use(x402Serve({ payTo: process.argv[2], network: DEVNET, routes: { "GET /data": "$0.01" } }));
app.get("/data", (req, res) => res.json({ hello: "paid" }));
app.listen(4021, () => console.log("http://localhost:4021/data costs $0.01"));
