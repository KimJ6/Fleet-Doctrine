# 개발 음향 기본 gain

역할 gain은 청취용 초기값이다. 비교 음원에는 이 gain만 한 번 적용했으며 master와 bus는 1.0으로 가정한다.
WAV의 기존 신호 레벨과 아래 gain은 별개다. 런타임의 현재 bus 값은 다르므로 도입 시 중복 감쇠를 피해야 한다.
측정치는 1회음의 최대 200ms RMS 또는 루프 전체 RMS이며, 청감상 존재감을 증명하지 않는다.

| 역할 | 파일 기준 레벨 dBFS | 제안 role gain | 원본 / 편집 |
|---|---:|---:|---|
| bolt_01 | -26.92 | 0.70128 | source retained |
| bolt_02 | -21.59 | 0.53615 | new render |
| bolt_03 | -17.68 | 0.48321 | new render |
| bolt_04 | -17.50 | 0.59591 | source retained |
| shield_hit_01 | -22.24 | 0.25814 | new render |
| shield_hit_02 | -21.27 | 0.29064 | new render |
| shield_hit_03 | -20.31 | 0.36754 | new render |
| shield_hit_04 | -20.34 | 0.46466 | source retained |
| hull_hit_01 | -22.93 | 0.31368 | new render |
| hull_hit_02 | -21.95 | 0.35274 | new render |
| hull_hit_03 | -20.78 | 0.43572 | new render |
| hull_hit_04 | -25.47 | 0.94114 | source retained |
| shield_break | -18.42 | 0.59006 | source retained |
| explosion_light | -19.61 | 0.85207 | prior candidate retained |
| explosion_destroyer | -15.48 | 0.74835 | source retained |
| ray_start | -18.94 | 0.49788 | new render |
| ray_end | -23.37 | 0.46622 | prior candidate retained |
| ray_loop | -16.68 | 0.27172 | source retained |
| ray_shield_contact | -32.06 | 0.80024 | new render |
| ray_hull_contact | -30.30 | 0.65345 | new render |
| engine_core | -33.71 | 0.68509 | prior candidate retained |
| engine_thrust | -30.84 | 0.55177 | prior candidate retained |
| engine_boost | -32.73 | 0.86416 | source retained |
| jump_depart | -14.63 | 0.53875 | source retained |
| jump_arrive | -15.83 | 0.69397 | source retained |
| fleet_alert | -11.08 | 0.17953 | source retained |
| mechanical_yaw_01 | -32.66 | 0.42973 | prior candidate retained |
| mechanical_yaw_02 | -32.75 | 0.43404 | prior candidate retained |
| mechanical_yaw_03 | -32.81 | 0.43706 | prior candidate retained |
| mechanical_yaw_04 | -32.31 | 0.41259 | prior candidate retained |
| mechanical_pitch_01 | -33.19 | 0.45678 | prior candidate retained |
| mechanical_pitch_02 | -33.20 | 0.45693 | prior candidate retained |
| mechanical_pitch_03 | -33.09 | 0.45146 | prior candidate retained |
| mechanical_pitch_04 | -32.93 | 0.44323 | prior candidate retained |
