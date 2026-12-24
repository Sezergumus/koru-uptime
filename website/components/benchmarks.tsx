// Presents the engineering choices and the recorded local measurements from docs/performance.md.
const CHOICES = [
  [
    'Nothing else to run',
    'No database server, no queue, no agents. One process and one SQLite file you can back up while it runs.',
  ],
  [
    'Numbers you can trust',
    'Time Koru could not observe is left out of uptime, not counted as good. Percentiles are never averaged.',
  ],
  [
    'Private by default',
    'Secrets are encrypted with AES-256-GCM. The status page never shows addresses, headers, or raw errors.',
  ],
  [
    'Fits what you have',
    'Prometheus metrics, status badges for your README, and a command line that works without the dashboard.',
  ],
] as const;

export function Benchmarks() {
  return (
    <section id="benchmarks" className="band">
      <div className="page section">
        <div className="footprint">
          <p className="footprint-figure">
            92.4<small>MB</small>
          </p>
          <div>
            <h2>Memory for 200 active monitors</h2>
            <p className="lead">
              Measured on our own machine without the dashboard; with it, 92.9
              MB. Koru starts in under half a second.
            </p>
          </div>
        </div>
        <dl className="choices">
          {CHOICES.map(([title, text]) => (
            <div key={title}>
              <dt>{title}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
        <details className="measurement-details mt-8">
          <summary>How this was measured</summary>
          <div className="pb-2">
            <p className="mt-8 text-[14px] leading-relaxed text-[#A4A9B1]">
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
            <p className="mt-2 text-[14px] leading-relaxed text-[#A4A9B1]">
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
            <p className="mt-5 text-[14px] leading-relaxed text-[#A4A9B1]">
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
