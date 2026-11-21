// Presents the recorded local measurements from docs/performance.md.
const MEMORY = [
  ['Headless · initial RSS', '90.0'],
  ['Headless · active RSS', '92.4'],
  ['Full SPA · active RSS', '92.9'],
] as const;

export function Benchmarks() {
  return (
    <section
      id="benchmarks"
      className="border-y border-white/[0.06] bg-[#0B0C0E]"
    >
      <div className="site-section">
        <p className="eyebrow">Benchmarks</p>
        <h2 className="section-title">Measured on 200 active monitors.</h2>
        <div className="mt-10 grid gap-8 sm:grid-cols-3">
          {MEMORY.map(([label, value]) => (
            <div key={label}>
              <p className="text-[13px] text-[#8A8F98]">{label}</p>
              <p className="font-mono-tabular mt-3 text-5xl tracking-[-0.06em]">
                {value}
                <span className="ml-2 text-lg tracking-normal text-[#8A8F98]">
                  MB
                </span>
              </p>
              <div
                className="relative mt-5 h-1 bg-white/[0.08]"
                aria-hidden="true"
              >
                <div
                  className="h-full bg-[#A1A6B0]"
                  style={{ width: `${value}%` }}
                />
                <span className="absolute -top-1 right-0 h-3 w-px bg-white/50" />
              </div>
              <p className="font-mono-tabular mt-2 text-right text-[11px] text-[#8A8F98]">
                100 MB target
              </p>
            </div>
          ))}
        </div>
        <p className="mt-8 text-[13px] leading-relaxed text-[#8A8F98]">
          Node 24.9.0 · Windows x64 · Ryzen 5 7500F. 200 loopback HTTP monitors,
          10 s interval, concurrency 10.
        </p>
        <dl className="mt-6 flex flex-wrap gap-x-12 gap-y-4 text-[13px]">
          <div>
            <dt className="text-[#8A8F98]">Headless startup</dt>
            <dd className="font-mono-tabular mt-1 text-lg">462.9 ms</dd>
          </div>
          <div>
            <dt className="text-[#8A8F98]">Full SPA startup</dt>
            <dd className="font-mono-tabular mt-1 text-lg">427.2 ms</dd>
          </div>
        </dl>
        <details className="measurement-details mt-8">
          <summary>Measurement details</summary>
          <div className="pb-2">
            <p className="mt-8 text-[13px] leading-relaxed text-[#8A8F98]">
              Node 24.9.0 · win32 x64 · AMD Ryzen 5 7500F (12 logical CPUs). 200
              loopback HTTP monitors, 10 s interval, 2,000 ms timeout,
              concurrency 10. Four seconds of active probing; SQLite WAL with
              synchronous=NORMAL. These are local measurements, not a capacity
              guarantee.
            </p>
            <div className="mt-8 overflow-x-auto">
              <table className="benchmark-table">
                <caption>Startup and WAL · 200 monitors</caption>
                <thead>
                  <tr>
                    <th scope="col">Mode</th>
                    <th scope="col">Startup (ms)</th>
                    <th scope="col">Initial RSS (MB)</th>
                    <th scope="col">Active RSS (MB)</th>
                    <th scope="col">WAL active frames</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row">koru serve --headless</th>
                    <td>462.9</td>
                    <td>90.0</td>
                    <td>92.4</td>
                    <td>89</td>
                  </tr>
                  <tr>
                    <th scope="row">koru serve (with SPA)</th>
                    <td>427.2</td>
                    <td>90.2</td>
                    <td>92.9</td>
                    <td>89</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <h3 className="mt-12 text-lg font-semibold">
              better-sqlite3 vs node:sqlite
            </h3>
            <p className="mt-2 text-[13px] leading-relaxed text-[#8A8F98]">
              5,000 prepared INSERT statements in one BEGIN IMMEDIATE … COMMIT
              transaction, followed by a filtered SELECT count(*).
            </p>
            <div className="mt-4 overflow-x-auto">
              <table className="benchmark-table">
                <caption className="sr-only">
                  SQLite driver comparison on Node 24.9.0
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Driver</th>
                    <th scope="col">5,000 inserts (ms)</th>
                    <th scope="col">Filtered SELECT (ms)</th>
                    <th scope="col">
                      Stability &amp; ergonomics on Node 24.9.0
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row">better-sqlite3 13.0.3</th>
                    <td>5.93</td>
                    <td>0.33</td>
                    <td>
                      Stable API; native .transaction().immediate() and
                      .pragma() wrappers; requires a native build toolchain.
                    </td>
                  </tr>
                  <tr>
                    <th scope="row">node:sqlite (DatabaseSync)</th>
                    <td>3.66</td>
                    <td>0.20</td>
                    <td>
                      Emits ExperimentalWarning; lacks .transaction() and
                      .pragma() wrappers.
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="mt-5 text-[13px] leading-relaxed text-[#8A8F98]">
              <strong className="font-medium text-[#EDEDEF]">
                Decision at measurement time:
              </strong>{' '}
              retain better-sqlite3 for v1 to avoid experimental-feature
              warnings and pre-stabilization APIs. Revisit once node:sqlite is
              stable across all supported Node LTS releases.
            </p>
          </div>
        </details>
      </div>
    </section>
  );
}
