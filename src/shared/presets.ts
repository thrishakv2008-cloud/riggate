import type { PresetFixture } from './types';

export const PRESET_FIXTURES: PresetFixture[] = [
  {
    id: 'arm-inverted-elbow',
    name: '6-DOF Arm — Inverted Elbow Limit',
    expectedVerdict: 'BLOCK',
    format: 'urdf',
    controllerFormat: 'yaml',
    description: 'URDF 6-DOF manipulator with inverted elbow bounds, degree-scale wrist limit, and controller velocity drift.',
    configText: `<robot name="arm_6dof_bench">
  <link name="base_link">
    <inertial>
      <mass value="4.8" />
    </inertial>
  </link>
  <link name="shoulder_link">
    <inertial>
      <mass value="2.3" />
    </inertial>
  </link>
  <link name="upper_arm_link">
    <inertial>
      <mass value="1.9" />
    </inertial>
  </link>
  <link name="elbow_link">
    <inertial>
      <mass value="1.1" />
    </inertial>
  </link>
  <link name="forearm_link">
    <inertial>
      <mass value="0.95" />
    </inertial>
  </link>
  <link name="wrist_link">
    <inertial>
      <mass value="0.5" />
    </inertial>
  </link>
  <link name="tool_flange">
    <inertial>
      <mass value="0.25" />
    </inertial>
  </link>

  <joint name="shoulder_pan" type="revolute">
    <parent link="base_link" />
    <child link="shoulder_link" />
    <axis xyz="0 0 1" />
    <limit lower="-2.60" upper="2.60" effort="28.0" velocity="1.8" />
  </joint>

  <joint name="shoulder_lift" type="revolute">
    <parent link="shoulder_link" />
    <child link="upper_arm_link" />
    <axis xyz="0 1 0" />
    <limit lower="-1.40" upper="1.80" effort="34.0" velocity="1.4" />
  </joint>

  <joint name="elbow_flex" type="revolute">
    <parent link="upper_arm_link" />
    <child link="elbow_link" />
    <axis xyz="0 1 0" />
    <limit lower="2.10" upper="-2.10" effort="18.0" velocity="2.0" />
  </joint>

  <joint name="forearm_roll" type="revolute">
    <parent link="elbow_link" />
    <child link="forearm_link" />
    <axis xyz="1 0 0" />
    <limit lower="-3.00" upper="3.00" effort="10.0" velocity="2.5" />
  </joint>

  <joint name="wrist_pitch" type="revolute">
    <parent link="forearm_link" />
    <child link="wrist_link" />
    <axis xyz="0 1 0" />
    <limit lower="-90" upper="90" effort="8.0" velocity="2.4" />
  </joint>

  <joint name="wrist_mount" type="fixed">
    <parent link="wrist_link" />
    <child link="tool_flange" />
  </joint>
</robot>`,
    controllerText: `controller:
  rate_hz: 250
  joints:
    shoulder_pan:
      lower: -2.50
      upper: 2.50
      effort: 26.0
      velocity: 1.6
    elbow_flex:
      lower: -2.00
      upper: 2.00
      effort: 18.0
      velocity: 3.2
    forearm_roll:
      lower: -2.90
      upper: 2.90
      effort: 10.0
      velocity: 2.4`,
    taskPrompt: 'Move a 1.0 kg calibration block at 0.5 m/s between bench trays.',
  },
  {
    id: 'mobile-base-tf',
    name: 'Mobile Base — Missing TF Frame & Stale Effort',
    expectedVerdict: 'BLOCK',
    format: 'yaml',
    controllerFormat: 'yaml',
    description: 'Differential drive mobile base with missing parent TF frame, stale zero effort cap, and NaN wheel damping.',
    configText: `robot: mobile_base_agv
payload_kg: 12.0
max_tcp_speed_mps: 1.2
links:
  - base_footprint
  - chassis_link
  - left_wheel_link
  - right_wheel_link
  - lidar_mount
joints:
  - name: chassis_mount
    type: fixed
    parent: odom_missing
    child: chassis_link
  - name: left_wheel_joint
    type: revolute
    parent: chassis_link
    child: left_wheel_link
    lower: -3.14
    upper: 3.14
    effort: 0.0
    velocity: 6.5
    damping: .nan
  - name: right_wheel_joint
    type: revolute
    parent: chassis_link
    child: right_wheel_link
    lower: -3.14
    upper: 3.14
    effort: 14.0
    velocity: 0.0
  - name: lidar_riser
    type: fixed
    parent: chassis_link
    child: lidar_mount
safety:
  estop_timeout_ms: null
  max_acceleration: 180.0`,
    controllerText: ``,
    taskPrompt: 'Drive mobile base carrying 8.0 kg sensor payload at 0.9 m/s.',
  },
  {
    id: 'gripper-payload-mismatch',
    name: 'Gripper — Payload vs. Max Force Mismatch',
    expectedVerdict: 'WARN',
    format: 'json',
    controllerFormat: 'json',
    description: 'Valid JSON parallel-jaw gripper whose declared finger force and speed conflict with the stated glass payload task.',
    configText: `{
  "robot": "parallel_gripper_p2",
  "payload_kg": 4.0,
  "max_tcp_speed_mps": 0.4,
  "links": [
    "wrist_mount",
    "left_jaw",
    "right_jaw"
  ],
  "joints": [
    {
      "name": "left_jaw_slide",
      "type": "prismatic",
      "parent": "wrist_mount",
      "child": "left_jaw",
      "lower": 0.0,
      "upper": 0.045,
      "effort": 2.4,
      "velocity": 0.18
    },
    {
      "name": "right_jaw_slide",
      "type": "prismatic",
      "parent": "wrist_mount",
      "child": "right_jaw",
      "lower": 0.0,
      "upper": 0.045,
      "effort": 2.4,
      "velocity": 0.18
    }
  ]
}`,
    controllerText: ``,
    taskPrompt: 'Pick a 2.5 kg borosilicate glass beaker at 0.85 m/s near human operator.',
  },
  {
    id: 'rover-clean-baseline',
    name: 'Benchtop Rover — Clean Baseline',
    expectedVerdict: 'PASS',
    format: 'urdf',
    controllerFormat: 'yaml',
    description: 'Clean URDF rover chassis and controller overrides aligned with low-speed bench verification.',
    configText: `<robot name="benchtop_rover_v1">
  <link name="base_link">
    <inertial>
      <mass value="6.4" />
    </inertial>
  </link>
  <link name="fl_wheel">
    <inertial>
      <mass value="0.7" />
    </inertial>
  </link>
  <link name="fr_wheel">
    <inertial>
      <mass value="0.7" />
    </inertial>
  </link>
  <link name="rl_wheel">
    <inertial>
      <mass value="0.7" />
    </inertial>
  </link>
  <link name="rr_wheel">
    <inertial>
      <mass value="0.7" />
    </inertial>
  </link>
  <link name="camera_mast">
    <inertial>
      <mass value="0.4" />
    </inertial>
  </link>

  <joint name="fl_drive" type="revolute">
    <parent link="base_link" />
    <child link="fl_wheel" />
    <axis xyz="0 1 0" />
    <limit lower="-3.14" upper="3.14" effort="16.0" velocity="3.2" />
  </joint>

  <joint name="fr_drive" type="revolute">
    <parent link="base_link" />
    <child link="fr_wheel" />
    <axis xyz="0 1 0" />
    <limit lower="-3.14" upper="3.14" effort="16.0" velocity="3.2" />
  </joint>

  <joint name="rl_drive" type="revolute">
    <parent link="base_link" />
    <child link="rl_wheel" />
    <axis xyz="0 1 0" />
    <limit lower="-3.14" upper="3.14" effort="16.0" velocity="3.2" />
  </joint>

  <joint name="rr_drive" type="revolute">
    <parent link="base_link" />
    <child link="rr_wheel" />
    <axis xyz="0 1 0" />
    <limit lower="-3.14" upper="3.14" effort="16.0" velocity="3.2" />
  </joint>

  <joint name="mast_mount" type="fixed">
    <parent link="base_link" />
    <child link="camera_mast" />
  </joint>
</robot>`,
    controllerText: `controller:
  rate_hz: 200
  joints:
    fl_drive:
      lower: -3.00
      upper: 3.00
      effort: 14.0
      velocity: 2.8
    fr_drive:
      lower: -3.00
      upper: 3.00
      effort: 14.0
      velocity: 2.8
    rl_drive:
      lower: -3.00
      upper: 3.00
      effort: 14.0
      velocity: 2.8
    rr_drive:
      lower: -3.00
      upper: 3.00
      effort: 14.0
      velocity: 2.8`,
    taskPrompt: 'Roll benchtop rover carrying 0.6 kg camera rig at 0.35 m/s across test track.',
  },
];

export const DEFAULT_PRESET = PRESET_FIXTURES[0];
