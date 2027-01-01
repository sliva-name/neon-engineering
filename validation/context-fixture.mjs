export const goal='Проведи независимый архитектурный аудит взаимодействия двух сервисов в текущем проекте. Цель: ускорить сканирование и обработку результатов, упростить код и убрать дублирование, сохранив корректность CDC, идемпотентность, ACK и порядок финализации. Режим строго read-only.';
// Sanitized traces use the real tool argument shapes and stage descriptions
// observed in live A/B. They deliberately do not carry the user's code/logs.
export const trace=[
 ['Mapping workspace repositories and revisions','run_command',{CommandLine:JSON.stringify('echo "=== TRACKED ===" && git -C /fixture/one ls-files | head -n 300')},'files\nCommand exited with code 0'],
 ['Tracing service execution and publish path','read_file',{Path:'/fixture/one/runner.py'},'data'],
 ['Tracing result intake and routing','read_file',{Path:'/fixture/two/input.go'},'data'],
 ['Analyzing live Prometheus metrics and compose settings','run_command',{CommandLine:JSON.stringify('curl -s --max-time 2 http://127.0.0.1:6060/metrics | grep -E \'^(scan_|go_)\'')},'scan_duration_seconds_sum{stage="decode"} 40.12\nscan_duration_seconds_count{stage="decode"} 1000\nCommand exited with code 0'],
 ['Inspecting consumer compose, copy stream, and legacy duplication','read_file',{Path:'/fixture/two/copy.go'},'data'],
 ['Auditing service defaults, benchmarks, and interservice contracts','read_file',{Path:'/fixture/one/config.py'},'data'],
 ['Verifying candidate SQL, delivery ACK, and code sizes','read_file',{Path:'/fixture/two/finalize.go'},'data'],
 ['Checking outbox relay, publisher, and structure handshake','read_file',{Path:'/fixture/two/relay.go'},'data'],
 ['Checking SQLite checkpoint writes and pipeline routing','read_file',{Path:'/fixture/one/checkpoint.py'},'data'],
 ['Verifying versioned facts SQL, legacy imports, and checkpoint reads','read_file',{Path:'/fixture/two/parts.go'},'data'],
];
