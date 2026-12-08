(module
 (type $0 (func (param i32)))
 (type $1 (func (param f32) (result f32)))
 (type $2 (func))
 (type $3 (func (param i32 i32)))
 (type $4 (func (param i32 i32) (result i32)))
 (type $5 (func (param i32 i32 i32 i32 i32 i32 i32)))
 (type $6 (func (param i32 i32 i32 i32)))
 (type $7 (func (result i32)))
 (type $8 (func (param i32 i32 f32)))
 (type $9 (func (param i32 i32 i64)))
 (type $10 (func (param i32) (result i32)))
 (type $11 (func (param i32 i32 f32 i32 i32 f32 i32 f32 f32)))
 (type $12 (func (param i32 i32 i32 i32 i32) (result i32)))
 (type $13 (func (param i32 i32 i32) (result f32)))
 (type $14 (func (param i32 i32 i32 i32 i32 i32 i32 i32 i32 i32) (result i32)))
 (type $15 (func (param i32 i32 i32 i32 i32 i32 i32 i32 i32 i32)))
 (type $16 (func (param i32 i32 i32 i32 i32 i32 i32 i32 i32 i32 i32 i32)))
 (import "env" "abort" (func $~lib/builtins/abort (param i32 i32 i32 i32)))
 (global $~lib/math/rempio2f_y (mut f64) (f64.const 0))
 (global $~lib/rt/itcms/total (mut i32) (i32.const 0))
 (global $~lib/rt/itcms/threshold (mut i32) (i32.const 0))
 (global $~lib/rt/itcms/state (mut i32) (i32.const 0))
 (global $~lib/rt/itcms/visitCount (mut i32) (i32.const 0))
 (global $~lib/rt/itcms/pinSpace (mut i32) (i32.const 0))
 (global $~lib/rt/itcms/iter (mut i32) (i32.const 0))
 (global $~lib/rt/itcms/toSpace (mut i32) (i32.const 0))
 (global $~lib/rt/itcms/white (mut i32) (i32.const 0))
 (global $~lib/rt/itcms/fromSpace (mut i32) (i32.const 0))
 (global $~lib/rt/tlsf/ROOT (mut i32) (i32.const 0))
 (global $~lib/rt/__rtti_base i32 (i32.const 1968))
 (global $~lib/memory/__stack_pointer (mut i32) (i32.const 34760))
 (memory $0 1)
 (data $0 (i32.const 1030) "\f0?t\85\15\d3\b0\d9\ef?\0f\89\f9lX\b5\ef?Q[\12\d0\01\93\ef?{Q}<\b8r\ef?\aa\b9h1\87T\ef?8bunz8\ef?\e1\de\1f\f5\9d\1e\ef?\15\b71\n\fe\06\ef?\cb\a9:7\a7\f1\ee?\"4\12L\a6\de\ee?-\89a`\08\ce\ee?\'*6\d5\da\bf\ee?\82O\9dV+\b4\ee?)TH\dd\07\ab\ee?\85U:\b0~\a4\ee?\cd;\7ff\9e\a0\ee?t_\ec\e8u\9f\ee?\87\01\ebs\14\a1\ee?\13\ceL\99\89\a5\ee?\db\a0*B\e5\ac\ee?\e5\c5\cd\b07\b7\ee?\90\f0\a3\82\91\c4\ee?]%>\b2\03\d5\ee?\ad\d3Z\99\9f\e8\ee?G^\fb\f2v\ff\ee?\9cR\85\dd\9b\19\ef?i\90\ef\dc 7\ef?\87\a4\fb\dc\18X\ef?_\9b{3\97|\ef?\da\90\a4\a2\af\a4\ef?@En[v\d0\ef?")
 (data $1 (i32.const 1280) ")\15DNn\83\f9\a2\c0\dd4\f5\d1W\'\fcA\90C<\99\95b\dba\c5\bb\de\abcQ\fe")
 (data $2 (i32.const 1324) ",")
 (data $2.1 (i32.const 1336) "\02\00\00\00\1c\00\00\00I\00n\00v\00a\00l\00i\00d\00 \00l\00e\00n\00g\00t\00h")
 (data $3 (i32.const 1372) "<")
 (data $3.1 (i32.const 1384) "\02\00\00\00&\00\00\00~\00l\00i\00b\00/\00s\00t\00a\00t\00i\00c\00a\00r\00r\00a\00y\00.\00t\00s")
 (data $4 (i32.const 1436) "<")
 (data $4.1 (i32.const 1448) "\02\00\00\00(\00\00\00A\00l\00l\00o\00c\00a\00t\00i\00o\00n\00 \00t\00o\00o\00 \00l\00a\00r\00g\00e")
 (data $5 (i32.const 1500) "<")
 (data $5.1 (i32.const 1512) "\02\00\00\00 \00\00\00~\00l\00i\00b\00/\00r\00t\00/\00i\00t\00c\00m\00s\00.\00t\00s")
 (data $8 (i32.const 1628) "<")
 (data $8.1 (i32.const 1640) "\02\00\00\00$\00\00\00I\00n\00d\00e\00x\00 \00o\00u\00t\00 \00o\00f\00 \00r\00a\00n\00g\00e")
 (data $9 (i32.const 1692) ",")
 (data $9.1 (i32.const 1704) "\02\00\00\00\14\00\00\00~\00l\00i\00b\00/\00r\00t\00.\00t\00s")
 (data $11 (i32.const 1772) "<")
 (data $11.1 (i32.const 1784) "\02\00\00\00\1e\00\00\00~\00l\00i\00b\00/\00r\00t\00/\00t\00l\00s\00f\00.\00t\00s")
 (data $12 (i32.const 1836) "<")
 (data $12.1 (i32.const 1848) "\02\00\00\00*\00\00\00O\00b\00j\00e\00c\00t\00 \00a\00l\00r\00e\00a\00d\00y\00 \00p\00i\00n\00n\00e\00d")
 (data $13 (i32.const 1900) "<")
 (data $13.1 (i32.const 1912) "\02\00\00\00(\00\00\00O\00b\00j\00e\00c\00t\00 \00i\00s\00 \00n\00o\00t\00 \00p\00i\00n\00n\00e\00d")
 (data $14 (i32.const 1968) "\05\00\00\00 \00\00\00 \00\00\00 \00\00\00\00\00\00\00$\19")
 (export "dotF32Simd" (func $wasm/kokoro_simd/dotF32Simd))
 (export "linearF32Simd" (func $wasm/kokoro_simd/linearF32Simd))
 (export "bilstmF32Simd" (func $wasm/kokoro_simd/bilstmF32Simd))
 (export "adainSnake1dFP32" (func $wasm/kokoro_simd/adainSnake1dFP32))
 (export "conv1dF32" (func $wasm/kokoro_simd/conv1dF32))
 (export "convTranspose1dF32" (func $wasm/kokoro_simd/convTranspose1dF32))
 (export "sineGenFP32" (func $wasm/kokoro_simd/sineGenFP32))
 (export "istft20FP32" (func $wasm/kokoro_simd/istft20FP32))
 (export "__new" (func $~lib/rt/itcms/__new))
 (export "__pin" (func $~lib/rt/itcms/__pin))
 (export "__unpin" (func $~lib/rt/itcms/__unpin))
 (export "__collect" (func $~lib/rt/itcms/__collect))
 (export "__rtti_base" (global $~lib/rt/__rtti_base))
 (export "memory" (memory $0))
 (start $~start)
 (func $~lib/rt/itcms/__visit (param $0 i32)
  local.get $0
  i32.eqz
  if
   return
  end
  global.get $~lib/rt/itcms/white
  local.get $0
  i32.const 20
  i32.sub
  local.tee $0
  i32.load offset=4
  i32.const 3
  i32.and
  i32.eq
  if
   local.get $0
   call $~lib/rt/itcms/Object#makeGray
   global.get $~lib/rt/itcms/visitCount
   i32.const 1
   i32.add
   global.set $~lib/rt/itcms/visitCount
  end
 )
 (func $~lib/math/NativeMathf.exp (param $0 f32) (result f32)
  (local $1 f64)
  (local $2 i64)
  (local $3 i32)
  (local $4 i32)
  (local $5 f64)
  local.get $0
  f64.promote_f32
  local.set $1
  block $~lib/util/math/expf_lut|inlined.0 (result f32)
   local.get $0
   i32.reinterpret_f32
   local.tee $3
   i32.const 20
   i32.shr_u
   i32.const 2047
   i32.and
   local.tee $4
   i32.const 1067
   i32.ge_u
   if
    f32.const 0
    local.get $3
    i32.const -8388608
    i32.eq
    br_if $~lib/util/math/expf_lut|inlined.0
    drop
    local.get $0
    local.get $0
    f32.add
    local.get $4
    i32.const 2040
    i32.ge_u
    br_if $~lib/util/math/expf_lut|inlined.0
    drop
    local.get $0
    f32.const 1701411834604692317316873e14
    f32.mul
    local.get $0
    f32.const 88.72283172607422
    f32.gt
    br_if $~lib/util/math/expf_lut|inlined.0
    drop
    f32.const 0
    local.get $0
    f32.const -103.97207641601562
    f32.lt
    br_if $~lib/util/math/expf_lut|inlined.0
    drop
   end
   local.get $1
   f64.const 46.16624130844683
   f64.mul
   local.tee $1
   f64.const 6755399441055744
   f64.add
   local.tee $5
   i64.reinterpret_f64
   local.set $2
   local.get $1
   local.get $5
   f64.const -6755399441055744
   f64.add
   f64.sub
   local.tee $1
   f64.const 0.021660849396613134
   f64.mul
   f64.const 1
   f64.add
   local.get $1
   f64.const 1.6938359250920212e-06
   f64.mul
   f64.const 2.3459809789509004e-04
   f64.add
   local.get $1
   local.get $1
   f64.mul
   f64.mul
   f64.add
   local.get $2
   i32.wrap_i64
   i32.const 31
   i32.and
   i32.const 3
   i32.shl
   i32.const 1024
   i32.add
   i64.load
   local.get $2
   i64.const 47
   i64.shl
   i64.add
   f64.reinterpret_i64
   f64.mul
   f32.demote_f64
  end
 )
 (func $~lib/math/NativeMathf.tanh (param $0 f32) (result f32)
  (local $1 i32)
  (local $2 f32)
  local.get $0
  i32.reinterpret_f32
  i32.const 2147483647
  i32.and
  local.tee $1
  f32.reinterpret_i32
  local.set $2
  local.get $1
  i32.const 1057791828
  i32.gt_u
  if (result f32)
   local.get $1
   i32.const 1092616192
   i32.gt_u
   if (result f32)
    f32.const 0
    local.get $2
    f32.div
    f32.const 1
    f32.add
   else
    f32.const 1
    f32.const 2
    local.get $2
    local.get $2
    f32.add
    call $~lib/math/NativeMathf.expm1
    f32.const 2
    f32.add
    f32.div
    f32.sub
   end
  else
   local.get $1
   i32.const 1048757624
   i32.gt_u
   if (result f32)
    local.get $2
    local.get $2
    f32.add
    call $~lib/math/NativeMathf.expm1
    local.tee $2
    local.get $2
    f32.const 2
    f32.add
    f32.div
   else
    local.get $1
    i32.const 8388608
    i32.ge_u
    if (result f32)
     local.get $2
     f32.const -2
     f32.mul
     call $~lib/math/NativeMathf.expm1
     local.tee $2
     f32.neg
     local.get $2
     f32.const 2
     f32.add
     f32.div
    else
     local.get $2
    end
   end
  end
  local.get $0
  f32.copysign
 )
 (func $~lib/rt/itcms/step (result i32)
  (local $0 i32)
  (local $1 i32)
  (local $2 i32)
  block $break|0
   block $case2|0
    block $case1|0
     block $case0|0
      global.get $~lib/rt/itcms/state
      br_table $case0|0 $case1|0 $case2|0 $break|0
     end
     i32.const 1
     global.set $~lib/rt/itcms/state
     i32.const 0
     global.set $~lib/rt/itcms/visitCount
     call $~lib/rt/itcms/visitRoots
     global.get $~lib/rt/itcms/toSpace
     global.set $~lib/rt/itcms/iter
     global.get $~lib/rt/itcms/visitCount
     return
    end
    global.get $~lib/rt/itcms/white
    i32.eqz
    local.set $1
    global.get $~lib/rt/itcms/iter
    i32.load offset=4
    i32.const -4
    i32.and
    local.set $0
    loop $while-continue|1
     local.get $0
     global.get $~lib/rt/itcms/toSpace
     i32.ne
     if
      local.get $0
      global.set $~lib/rt/itcms/iter
      local.get $1
      local.get $0
      i32.load offset=4
      local.tee $2
      i32.const 3
      i32.and
      i32.ne
      if
       local.get $0
       local.get $2
       i32.const -4
       i32.and
       local.get $1
       i32.or
       i32.store offset=4
       i32.const 0
       global.set $~lib/rt/itcms/visitCount
       local.get $0
       i32.const 20
       i32.add
       call $~lib/rt/__visit_members
       global.get $~lib/rt/itcms/visitCount
       return
      end
      local.get $0
      i32.load offset=4
      i32.const -4
      i32.and
      local.set $0
      br $while-continue|1
     end
    end
    i32.const 0
    global.set $~lib/rt/itcms/visitCount
    call $~lib/rt/itcms/visitRoots
    global.get $~lib/rt/itcms/toSpace
    global.get $~lib/rt/itcms/iter
    i32.load offset=4
    i32.const -4
    i32.and
    i32.eq
    if
     global.get $~lib/memory/__stack_pointer
     local.set $0
     loop $while-continue|0
      local.get $0
      i32.const 34760
      i32.lt_u
      if
       local.get $0
       i32.load
       call $~lib/rt/itcms/__visit
       local.get $0
       i32.const 4
       i32.add
       local.set $0
       br $while-continue|0
      end
     end
     global.get $~lib/rt/itcms/iter
     i32.load offset=4
     i32.const -4
     i32.and
     local.set $0
     loop $while-continue|2
      local.get $0
      global.get $~lib/rt/itcms/toSpace
      i32.ne
      if
       local.get $1
       local.get $0
       i32.load offset=4
       local.tee $2
       i32.const 3
       i32.and
       i32.ne
       if
        local.get $0
        local.get $2
        i32.const -4
        i32.and
        local.get $1
        i32.or
        i32.store offset=4
        local.get $0
        i32.const 20
        i32.add
        call $~lib/rt/__visit_members
       end
       local.get $0
       i32.load offset=4
       i32.const -4
       i32.and
       local.set $0
       br $while-continue|2
      end
     end
     global.get $~lib/rt/itcms/fromSpace
     local.set $0
     global.get $~lib/rt/itcms/toSpace
     global.set $~lib/rt/itcms/fromSpace
     local.get $0
     global.set $~lib/rt/itcms/toSpace
     local.get $1
     global.set $~lib/rt/itcms/white
     local.get $0
     i32.load offset=4
     i32.const -4
     i32.and
     global.set $~lib/rt/itcms/iter
     i32.const 2
     global.set $~lib/rt/itcms/state
    end
    global.get $~lib/rt/itcms/visitCount
    return
   end
   global.get $~lib/rt/itcms/iter
   local.tee $0
   global.get $~lib/rt/itcms/toSpace
   i32.ne
   if
    local.get $0
    i32.load offset=4
    local.tee $1
    i32.const -4
    i32.and
    global.set $~lib/rt/itcms/iter
    global.get $~lib/rt/itcms/white
    i32.eqz
    local.get $1
    i32.const 3
    i32.and
    i32.ne
    if
     i32.const 0
     i32.const 1520
     i32.const 229
     i32.const 20
     call $~lib/builtins/abort
     unreachable
    end
    local.get $0
    i32.const 34760
    i32.lt_u
    if
     local.get $0
     i32.const 0
     i32.store offset=4
     local.get $0
     i32.const 0
     i32.store offset=8
    else
     global.get $~lib/rt/itcms/total
     local.get $0
     i32.load
     i32.const -4
     i32.and
     i32.const 4
     i32.add
     i32.sub
     global.set $~lib/rt/itcms/total
     local.get $0
     i32.const 4
     i32.add
     local.tee $0
     i32.const 34760
     i32.ge_u
     if
      global.get $~lib/rt/tlsf/ROOT
      i32.eqz
      if
       call $~lib/rt/tlsf/initialize
      end
      global.get $~lib/rt/tlsf/ROOT
      local.get $0
      i32.const 4
      i32.sub
      local.set $2
      local.get $0
      i32.const 15
      i32.and
      i32.const 1
      local.get $0
      select
      if (result i32)
       i32.const 1
      else
       local.get $2
       i32.load
       i32.const 1
       i32.and
      end
      if
       i32.const 0
       i32.const 1792
       i32.const 562
       i32.const 3
       call $~lib/builtins/abort
       unreachable
      end
      local.get $2
      local.get $2
      i32.load
      i32.const 1
      i32.or
      i32.store
      local.get $2
      call $~lib/rt/tlsf/insertBlock
     end
    end
    i32.const 10
    return
   end
   global.get $~lib/rt/itcms/toSpace
   global.get $~lib/rt/itcms/toSpace
   i32.store offset=4
   global.get $~lib/rt/itcms/toSpace
   global.get $~lib/rt/itcms/toSpace
   i32.store offset=8
   i32.const 0
   global.set $~lib/rt/itcms/state
  end
  i32.const 0
 )
 (func $~lib/math/NativeMathf.sin (param $0 f32) (result f32)
  (local $1 f64)
  (local $2 f64)
  (local $3 i32)
  (local $4 f64)
  (local $5 i64)
  (local $6 i32)
  (local $7 i32)
  (local $8 i64)
  (local $9 i64)
  local.get $0
  i32.reinterpret_f32
  local.tee $3
  i32.const 31
  i32.shr_u
  local.set $6
  block $folding-inner0
   local.get $3
   i32.const 2147483647
   i32.and
   local.tee $3
   i32.const 1061752794
   i32.le_u
   if
    local.get $3
    i32.const 964689920
    i32.lt_u
    if
     local.get $0
     return
    end
    local.get $0
    f64.promote_f32
    local.tee $2
    local.get $2
    f64.mul
    local.tee $1
    local.get $2
    f64.mul
    local.set $4
    br $folding-inner0
   end
   local.get $3
   i32.const 1081824209
   i32.le_u
   if
    local.get $3
    i32.const 1075235811
    i32.le_u
    if
     local.get $6
     if (result f32)
      local.get $0
      f64.promote_f32
      f64.const 1.5707963267948966
      f64.add
      local.tee $1
      local.get $1
      f64.mul
      local.tee $1
      local.get $1
      f64.mul
      local.set $2
      local.get $1
      f64.const -0.499999997251031
      f64.mul
      f64.const 1
      f64.add
      local.get $2
      f64.const 0.04166662332373906
      f64.mul
      f64.add
      local.get $2
      local.get $1
      f64.mul
      local.get $1
      f64.const 2.439044879627741e-05
      f64.mul
      f64.const -0.001388676377460993
      f64.add
      f64.mul
      f64.add
      f32.demote_f64
      f32.neg
     else
      local.get $0
      f64.promote_f32
      f64.const -1.5707963267948966
      f64.add
      local.tee $1
      local.get $1
      f64.mul
      local.tee $1
      local.get $1
      f64.mul
      local.set $2
      local.get $1
      f64.const -0.499999997251031
      f64.mul
      f64.const 1
      f64.add
      local.get $2
      f64.const 0.04166662332373906
      f64.mul
      f64.add
      local.get $2
      local.get $1
      f64.mul
      local.get $1
      f64.const 2.439044879627741e-05
      f64.mul
      f64.const -0.001388676377460993
      f64.add
      f64.mul
      f64.add
      f32.demote_f64
     end
     return
    end
    local.get $0
    f64.promote_f32
    local.tee $1
    f64.const 3.141592653589793
    f64.add
    local.get $1
    f64.const -3.141592653589793
    f64.add
    local.get $6
    select
    f64.neg
    local.tee $2
    local.get $2
    f64.mul
    local.tee $1
    local.get $2
    f64.mul
    local.set $4
    br $folding-inner0
   end
   local.get $3
   i32.const 1088565717
   i32.le_u
   if
    local.get $3
    i32.const 1085271519
    i32.le_u
    if
     local.get $6
     if (result f32)
      local.get $0
      f64.promote_f32
      f64.const 4.71238898038469
      f64.add
      local.tee $1
      local.get $1
      f64.mul
      local.tee $1
      local.get $1
      f64.mul
      local.set $2
      local.get $1
      f64.const -0.499999997251031
      f64.mul
      f64.const 1
      f64.add
      local.get $2
      f64.const 0.04166662332373906
      f64.mul
      f64.add
      local.get $2
      local.get $1
      f64.mul
      local.get $1
      f64.const 2.439044879627741e-05
      f64.mul
      f64.const -0.001388676377460993
      f64.add
      f64.mul
      f64.add
      f32.demote_f64
     else
      local.get $0
      f64.promote_f32
      f64.const -4.71238898038469
      f64.add
      local.tee $1
      local.get $1
      f64.mul
      local.tee $1
      local.get $1
      f64.mul
      local.set $2
      local.get $1
      f64.const -0.499999997251031
      f64.mul
      f64.const 1
      f64.add
      local.get $2
      f64.const 0.04166662332373906
      f64.mul
      f64.add
      local.get $2
      local.get $1
      f64.mul
      local.get $1
      f64.const 2.439044879627741e-05
      f64.mul
      f64.const -0.001388676377460993
      f64.add
      f64.mul
      f64.add
      f32.demote_f64
      f32.neg
     end
     return
    end
    local.get $0
    f64.promote_f32
    local.tee $1
    f64.const 6.283185307179586
    f64.add
    local.get $1
    f64.const -6.283185307179586
    f64.add
    local.get $6
    select
    local.tee $2
    local.get $2
    f64.mul
    local.tee $1
    local.get $2
    f64.mul
    local.set $4
    br $folding-inner0
   end
   local.get $3
   i32.const 2139095040
   i32.ge_u
   if
    local.get $0
    local.get $0
    f32.sub
    return
   end
   block $~lib/math/rempio2f|inlined.0 (result i32)
    local.get $3
    i32.const 1305022427
    i32.lt_u
    if
     local.get $0
     f64.promote_f32
     local.tee $1
     f64.const 0.6366197723675814
     f64.mul
     f64.nearest
     local.set $2
     local.get $1
     local.get $2
     f64.const 1.5707963109016418
     f64.mul
     f64.sub
     local.get $2
     f64.const 1.5893254773528196e-08
     f64.mul
     f64.sub
     global.set $~lib/math/rempio2f_y
     local.get $2
     i32.trunc_sat_f64_s
     br $~lib/math/rempio2f|inlined.0
    end
    local.get $3
    i32.const 23
    i32.shr_s
    i32.const 152
    i32.sub
    local.tee $7
    i32.const 63
    i32.and
    i64.extend_i32_s
    local.set $8
    local.get $7
    i32.const 6
    i32.shr_s
    i32.const 3
    i32.shl
    i32.const 1280
    i32.add
    local.tee $7
    i64.load offset=8
    local.set $5
    f64.const 8.515303950216386e-20
    local.get $0
    f64.promote_f32
    f64.copysign
    local.get $3
    i32.const 8388607
    i32.and
    i32.const 8388608
    i32.or
    i64.extend_i32_s
    local.tee $9
    local.get $7
    i64.load
    local.get $8
    i64.shl
    local.get $5
    i64.const 64
    local.get $8
    i64.sub
    i64.shr_u
    i64.or
    i64.mul
    local.get $8
    i64.const 32
    i64.gt_u
    if (result i64)
     local.get $5
     local.get $8
     i64.const 32
     i64.sub
     i64.shl
     local.get $7
     i64.load offset=16
     i64.const 96
     local.get $8
     i64.sub
     i64.shr_u
     i64.or
    else
     local.get $5
     i64.const 32
     local.get $8
     i64.sub
     i64.shr_u
    end
    local.get $9
    i64.mul
    i64.const 32
    i64.shr_u
    i64.add
    local.tee $5
    i64.const 2
    i64.shl
    local.tee $8
    f64.convert_i64_s
    f64.mul
    global.set $~lib/math/rempio2f_y
    i32.const 0
    local.get $5
    i64.const 62
    i64.shr_u
    local.get $8
    i64.const 63
    i64.shr_u
    i64.add
    i32.wrap_i64
    local.tee $3
    i32.sub
    local.get $3
    local.get $6
    select
   end
   local.set $3
   global.get $~lib/math/rempio2f_y
   local.set $1
   local.get $3
   i32.const 1
   i32.and
   if (result f32)
    local.get $1
    local.get $1
    f64.mul
    local.tee $1
    local.get $1
    f64.mul
    local.set $2
    local.get $1
    f64.const -0.499999997251031
    f64.mul
    f64.const 1
    f64.add
    local.get $2
    f64.const 0.04166662332373906
    f64.mul
    f64.add
    local.get $2
    local.get $1
    f64.mul
    local.get $1
    f64.const 2.439044879627741e-05
    f64.mul
    f64.const -0.001388676377460993
    f64.add
    f64.mul
    f64.add
    f32.demote_f64
   else
    local.get $1
    local.get $1
    local.get $1
    f64.mul
    local.tee $2
    local.get $1
    f64.mul
    local.tee $1
    local.get $2
    f64.const 0.008333329385889463
    f64.mul
    f64.const -0.16666666641626524
    f64.add
    f64.mul
    f64.add
    local.get $1
    local.get $2
    local.get $2
    f64.mul
    f64.mul
    local.get $2
    f64.const 2.718311493989822e-06
    f64.mul
    f64.const -1.9839334836096632e-04
    f64.add
    f64.mul
    f64.add
    f32.demote_f64
   end
   local.tee $0
   f32.neg
   local.get $0
   local.get $3
   i32.const 2
   i32.and
   select
   return
  end
  local.get $2
  local.get $4
  local.get $1
  f64.const 0.008333329385889463
  f64.mul
  f64.const -0.16666666641626524
  f64.add
  f64.mul
  f64.add
  local.get $4
  local.get $1
  local.get $1
  f64.mul
  f64.mul
  local.get $1
  f64.const 2.718311493989822e-06
  f64.mul
  f64.const -1.9839334836096632e-04
  f64.add
  f64.mul
  f64.add
  f32.demote_f64
 )
 (func $~lib/rt/tlsf/removeBlock (param $0 i32) (param $1 i32)
  (local $2 i32)
  (local $3 i32)
  (local $4 i32)
  (local $5 i32)
  local.get $1
  i32.load
  local.tee $3
  i32.const 1
  i32.and
  i32.eqz
  if
   i32.const 0
   i32.const 1792
   i32.const 268
   i32.const 14
   call $~lib/builtins/abort
   unreachable
  end
  local.get $3
  i32.const -4
  i32.and
  local.tee $3
  i32.const 12
  i32.lt_u
  if
   i32.const 0
   i32.const 1792
   i32.const 270
   i32.const 14
   call $~lib/builtins/abort
   unreachable
  end
  local.get $3
  i32.const 256
  i32.lt_u
  if (result i32)
   local.get $3
   i32.const 4
   i32.shr_u
  else
   i32.const 31
   i32.const 1073741820
   local.get $3
   local.get $3
   i32.const 1073741820
   i32.ge_u
   select
   local.tee $3
   i32.clz
   i32.sub
   local.tee $4
   i32.const 7
   i32.sub
   local.set $2
   local.get $3
   local.get $4
   i32.const 4
   i32.sub
   i32.shr_u
   i32.const 16
   i32.xor
  end
  local.tee $3
  i32.const 16
  i32.lt_u
  local.get $2
  i32.const 23
  i32.lt_u
  i32.and
  i32.eqz
  if
   i32.const 0
   i32.const 1792
   i32.const 284
   i32.const 14
   call $~lib/builtins/abort
   unreachable
  end
  local.get $1
  i32.load offset=8
  local.set $5
  local.get $1
  i32.load offset=4
  local.tee $4
  if
   local.get $4
   local.get $5
   i32.store offset=8
  end
  local.get $5
  if
   local.get $5
   local.get $4
   i32.store offset=4
  end
  local.get $1
  local.get $0
  local.get $2
  i32.const 4
  i32.shl
  local.get $3
  i32.add
  i32.const 2
  i32.shl
  i32.add
  local.tee $1
  i32.load offset=96
  i32.eq
  if
   local.get $1
   local.get $5
   i32.store offset=96
   local.get $5
   i32.eqz
   if
    local.get $0
    local.get $2
    i32.const 2
    i32.shl
    i32.add
    local.tee $1
    i32.load offset=4
    i32.const -2
    local.get $3
    i32.rotl
    i32.and
    local.set $3
    local.get $1
    local.get $3
    i32.store offset=4
    local.get $3
    i32.eqz
    if
     local.get $0
     local.get $0
     i32.load
     i32.const -2
     local.get $2
     i32.rotl
     i32.and
     i32.store
    end
   end
  end
 )
 (func $~lib/rt/tlsf/insertBlock (param $0 i32) (param $1 i32)
  (local $2 i32)
  (local $3 i32)
  (local $4 i32)
  (local $5 i32)
  (local $6 i32)
  local.get $1
  i32.eqz
  if
   i32.const 0
   i32.const 1792
   i32.const 201
   i32.const 14
   call $~lib/builtins/abort
   unreachable
  end
  local.get $1
  i32.load
  local.tee $3
  i32.const 1
  i32.and
  i32.eqz
  if
   i32.const 0
   i32.const 1792
   i32.const 203
   i32.const 14
   call $~lib/builtins/abort
   unreachable
  end
  local.get $1
  i32.const 4
  i32.add
  local.get $1
  i32.load
  i32.const -4
  i32.and
  i32.add
  local.tee $4
  i32.load
  local.tee $2
  i32.const 1
  i32.and
  if
   local.get $0
   local.get $4
   call $~lib/rt/tlsf/removeBlock
   local.get $1
   local.get $3
   i32.const 4
   i32.add
   local.get $2
   i32.const -4
   i32.and
   i32.add
   local.tee $3
   i32.store
   local.get $1
   i32.const 4
   i32.add
   local.get $1
   i32.load
   i32.const -4
   i32.and
   i32.add
   local.tee $4
   i32.load
   local.set $2
  end
  local.get $3
  i32.const 2
  i32.and
  if
   local.get $1
   i32.const 4
   i32.sub
   i32.load
   local.tee $1
   i32.load
   local.tee $6
   i32.const 1
   i32.and
   i32.eqz
   if
    i32.const 0
    i32.const 1792
    i32.const 221
    i32.const 16
    call $~lib/builtins/abort
    unreachable
   end
   local.get $0
   local.get $1
   call $~lib/rt/tlsf/removeBlock
   local.get $1
   local.get $6
   i32.const 4
   i32.add
   local.get $3
   i32.const -4
   i32.and
   i32.add
   local.tee $3
   i32.store
  end
  local.get $4
  local.get $2
  i32.const 2
  i32.or
  i32.store
  local.get $3
  i32.const -4
  i32.and
  local.tee $2
  i32.const 12
  i32.lt_u
  if
   i32.const 0
   i32.const 1792
   i32.const 233
   i32.const 14
   call $~lib/builtins/abort
   unreachable
  end
  local.get $4
  local.get $1
  i32.const 4
  i32.add
  local.get $2
  i32.add
  i32.ne
  if
   i32.const 0
   i32.const 1792
   i32.const 234
   i32.const 14
   call $~lib/builtins/abort
   unreachable
  end
  local.get $4
  i32.const 4
  i32.sub
  local.get $1
  i32.store
  local.get $2
  i32.const 256
  i32.lt_u
  if (result i32)
   local.get $2
   i32.const 4
   i32.shr_u
  else
   i32.const 31
   i32.const 1073741820
   local.get $2
   local.get $2
   i32.const 1073741820
   i32.ge_u
   select
   local.tee $2
   i32.clz
   i32.sub
   local.tee $3
   i32.const 7
   i32.sub
   local.set $5
   local.get $2
   local.get $3
   i32.const 4
   i32.sub
   i32.shr_u
   i32.const 16
   i32.xor
  end
  local.tee $2
  i32.const 16
  i32.lt_u
  local.get $5
  i32.const 23
  i32.lt_u
  i32.and
  i32.eqz
  if
   i32.const 0
   i32.const 1792
   i32.const 251
   i32.const 14
   call $~lib/builtins/abort
   unreachable
  end
  local.get $0
  local.get $5
  i32.const 4
  i32.shl
  local.get $2
  i32.add
  i32.const 2
  i32.shl
  i32.add
  i32.load offset=96
  local.set $3
  local.get $1
  i32.const 0
  i32.store offset=4
  local.get $1
  local.get $3
  i32.store offset=8
  local.get $3
  if
   local.get $3
   local.get $1
   i32.store offset=4
  end
  local.get $0
  local.get $5
  i32.const 4
  i32.shl
  local.get $2
  i32.add
  i32.const 2
  i32.shl
  i32.add
  local.get $1
  i32.store offset=96
  local.get $0
  local.get $0
  i32.load
  i32.const 1
  local.get $5
  i32.shl
  i32.or
  i32.store
  local.get $0
  local.get $5
  i32.const 2
  i32.shl
  i32.add
  local.tee $0
  local.get $0
  i32.load offset=4
  i32.const 1
  local.get $2
  i32.shl
  i32.or
  i32.store offset=4
 )
 (func $~lib/rt/itcms/Object#unlink (param $0 i32)
  (local $1 i32)
  local.get $0
  i32.load offset=4
  i32.const -4
  i32.and
  local.tee $1
  i32.eqz
  if
   local.get $0
   i32.load offset=8
   i32.eqz
   local.get $0
   i32.const 34760
   i32.lt_u
   i32.and
   i32.eqz
   if
    i32.const 0
    i32.const 1520
    i32.const 128
    i32.const 18
    call $~lib/builtins/abort
    unreachable
   end
   return
  end
  local.get $0
  i32.load offset=8
  local.tee $0
  i32.eqz
  if
   i32.const 0
   i32.const 1520
   i32.const 132
   i32.const 16
   call $~lib/builtins/abort
   unreachable
  end
  local.get $1
  local.get $0
  i32.store offset=8
  local.get $0
  local.get $1
  local.get $0
  i32.load offset=4
  i32.const 3
  i32.and
  i32.or
  i32.store offset=4
 )
 (func $~lib/rt/__visit_members (param $0 i32)
  block $invalid
   block $~lib/staticarray/StaticArray<f32>
    block $~lib/arraybuffer/ArrayBufferView
     block $~lib/string/String
      block $~lib/arraybuffer/ArrayBuffer
       block $~lib/object/Object
        local.get $0
        i32.const 8
        i32.sub
        i32.load
        br_table $~lib/object/Object $~lib/arraybuffer/ArrayBuffer $~lib/string/String $~lib/arraybuffer/ArrayBufferView $~lib/staticarray/StaticArray<f32> $invalid
       end
       return
      end
      return
     end
     return
    end
    local.get $0
    i32.load
    call $~lib/rt/itcms/__visit
    return
   end
   return
  end
  unreachable
 )
 (func $~lib/math/NativeMathf.expm1 (param $0 f32) (result f32)
  (local $1 i32)
  (local $2 f32)
  (local $3 i32)
  (local $4 f32)
  (local $5 i32)
  (local $6 f32)
  (local $7 f32)
  local.get $0
  i32.reinterpret_f32
  local.tee $5
  i32.const 2147483647
  i32.and
  local.set $3
  local.get $5
  i32.const 31
  i32.shr_u
  local.set $5
  local.get $3
  i32.const 1100331076
  i32.ge_u
  if
   local.get $3
   i32.const 2139095040
   i32.gt_u
   if
    local.get $0
    return
   end
   local.get $5
   if
    f32.const -1
    return
   end
   local.get $3
   i32.const 1118925335
   i32.gt_u
   if
    local.get $0
    f32.const 1701411834604692317316873e14
    f32.mul
    return
   end
  end
  local.get $3
  i32.const 1051816472
  i32.gt_u
  if
   local.get $0
   i32.const 1
   local.get $5
   i32.const 1
   i32.shl
   i32.sub
   local.get $0
   f32.const 1.4426950216293335
   f32.mul
   f32.const 0.5
   local.get $0
   f32.copysign
   f32.add
   i32.trunc_sat_f32_s
   local.get $3
   i32.const 1065686418
   i32.lt_u
   select
   local.tee $1
   f32.convert_i32_s
   local.tee $0
   f32.const 0.6931381225585938
   f32.mul
   f32.sub
   local.tee $2
   local.get $2
   local.get $0
   f32.const 9.05800061445916e-06
   f32.mul
   local.tee $2
   f32.sub
   local.tee $0
   f32.sub
   local.get $2
   f32.sub
   local.set $2
  else
   local.get $3
   i32.const 855638016
   i32.lt_u
   if
    local.get $0
    return
   end
  end
  f32.const 3
  local.get $0
  local.get $0
  f32.const 0.5
  f32.mul
  local.tee $6
  f32.mul
  local.tee $4
  local.get $4
  f32.const 1.5807170420885086e-03
  f32.mul
  f32.const -0.03333321213722229
  f32.add
  f32.mul
  f32.const 1
  f32.add
  local.tee $7
  local.get $6
  f32.mul
  f32.sub
  local.set $6
  local.get $4
  local.get $7
  local.get $6
  f32.sub
  f32.const 6
  local.get $0
  local.get $6
  f32.mul
  f32.sub
  f32.div
  f32.mul
  local.set $6
  local.get $1
  i32.eqz
  if
   local.get $0
   local.get $0
   local.get $6
   f32.mul
   local.get $4
   f32.sub
   f32.sub
   return
  end
  local.get $0
  local.get $6
  local.get $2
  f32.sub
  f32.mul
  local.get $2
  f32.sub
  local.get $4
  f32.sub
  local.set $2
  local.get $1
  i32.const -1
  i32.eq
  if
   local.get $0
   local.get $2
   f32.sub
   f32.const 0.5
   f32.mul
   f32.const -0.5
   f32.add
   return
  end
  local.get $1
  i32.const 1
  i32.eq
  if
   local.get $0
   f32.const -0.25
   f32.lt
   if
    local.get $2
    local.get $0
    f32.const 0.5
    f32.add
    f32.sub
    f32.const -2
    f32.mul
    return
   end
   local.get $0
   local.get $2
   f32.sub
   f32.const 2
   f32.mul
   f32.const 1
   f32.add
   return
  end
  local.get $1
  i32.const 127
  i32.add
  i32.const 23
  i32.shl
  f32.reinterpret_i32
  local.set $4
  local.get $1
  i32.const 0
  i32.lt_s
  local.get $1
  i32.const 56
  i32.gt_s
  i32.or
  if
   local.get $0
   local.get $2
   f32.sub
   f32.const 1
   f32.add
   local.tee $0
   local.get $0
   f32.add
   f32.const 1701411834604692317316873e14
   f32.mul
   local.get $0
   local.get $4
   f32.mul
   local.get $1
   i32.const 128
   i32.eq
   select
   f32.const -1
   f32.add
   return
  end
  local.get $0
  f32.const 1
  i32.const 127
  local.get $1
  i32.sub
  i32.const 23
  i32.shl
  f32.reinterpret_i32
  local.tee $0
  f32.sub
  local.get $2
  f32.sub
  f32.const 1
  local.get $2
  local.get $0
  f32.add
  f32.sub
  local.get $1
  i32.const 20
  i32.lt_s
  select
  f32.add
  local.get $4
  f32.mul
 )
 (func $~lib/math/NativeMathf.cos (param $0 f32) (result f32)
  (local $1 f64)
  (local $2 f64)
  (local $3 i32)
  (local $4 i64)
  (local $5 i32)
  (local $6 f64)
  (local $7 i32)
  (local $8 i64)
  (local $9 i64)
  local.get $0
  i32.reinterpret_f32
  local.tee $3
  i32.const 31
  i32.shr_u
  local.set $5
  block $folding-inner0
   local.get $3
   i32.const 2147483647
   i32.and
   local.tee $3
   i32.const 1061752794
   i32.le_u
   if
    local.get $3
    i32.const 964689920
    i32.lt_u
    if
     f32.const 1
     return
    end
    local.get $0
    f64.promote_f32
    local.tee $1
    local.get $1
    f64.mul
    local.tee $1
    local.get $1
    f64.mul
    local.set $2
    br $folding-inner0
   end
   local.get $3
   i32.const 1081824209
   i32.le_u
   if
    local.get $3
    i32.const 1075235811
    i32.gt_u
    if
     local.get $0
     f64.promote_f32
     local.tee $1
     f64.const 3.141592653589793
     f64.add
     local.get $1
     f64.const -3.141592653589793
     f64.add
     local.get $5
     select
     local.tee $1
     local.get $1
     f64.mul
     local.tee $1
     local.get $1
     f64.mul
     local.set $2
     local.get $1
     f64.const -0.499999997251031
     f64.mul
     f64.const 1
     f64.add
     local.get $2
     f64.const 0.04166662332373906
     f64.mul
     f64.add
     local.get $2
     local.get $1
     f64.mul
     local.get $1
     f64.const 2.439044879627741e-05
     f64.mul
     f64.const -0.001388676377460993
     f64.add
     f64.mul
     f64.add
     f32.demote_f64
     f32.neg
     return
    else
     local.get $5
     if (result f64)
      local.get $0
      f64.promote_f32
      f64.const 1.5707963267948966
      f64.add
      local.tee $2
      local.get $2
      f64.mul
      local.tee $1
      local.get $2
      f64.mul
     else
      f64.const 1.5707963267948966
      local.get $0
      f64.promote_f32
      f64.sub
      local.tee $2
      local.get $2
      f64.mul
      local.tee $1
      local.get $2
      f64.mul
     end
     local.set $6
     local.get $2
     local.get $6
     local.get $1
     f64.const 0.008333329385889463
     f64.mul
     f64.const -0.16666666641626524
     f64.add
     f64.mul
     f64.add
     local.get $6
     local.get $1
     local.get $1
     f64.mul
     f64.mul
     local.get $1
     f64.const 2.718311493989822e-06
     f64.mul
     f64.const -1.9839334836096632e-04
     f64.add
     f64.mul
     f64.add
     f32.demote_f64
     return
    end
    unreachable
   end
   local.get $3
   i32.const 1088565717
   i32.le_u
   if
    local.get $3
    i32.const 1085271519
    i32.gt_u
    if
     local.get $0
     f64.promote_f32
     local.tee $1
     f64.const 6.283185307179586
     f64.add
     local.get $1
     f64.const -6.283185307179586
     f64.add
     local.get $5
     select
     local.tee $1
     local.get $1
     f64.mul
     local.tee $1
     local.get $1
     f64.mul
     local.set $2
     br $folding-inner0
    else
     local.get $5
     if (result f64)
      local.get $0
      f32.neg
      f64.promote_f32
      f64.const -4.71238898038469
      f64.add
      local.tee $2
      local.get $2
      f64.mul
      local.tee $1
      local.get $2
      f64.mul
     else
      local.get $0
      f64.promote_f32
      f64.const -4.71238898038469
      f64.add
      local.tee $2
      local.get $2
      f64.mul
      local.tee $1
      local.get $2
      f64.mul
     end
     local.set $6
     local.get $2
     local.get $6
     local.get $1
     f64.const 0.008333329385889463
     f64.mul
     f64.const -0.16666666641626524
     f64.add
     f64.mul
     f64.add
     local.get $6
     local.get $1
     local.get $1
     f64.mul
     f64.mul
     local.get $1
     f64.const 2.718311493989822e-06
     f64.mul
     f64.const -1.9839334836096632e-04
     f64.add
     f64.mul
     f64.add
     f32.demote_f64
     return
    end
    unreachable
   end
   local.get $3
   i32.const 2139095040
   i32.ge_u
   if
    local.get $0
    local.get $0
    f32.sub
    return
   end
   block $~lib/math/rempio2f|inlined.1 (result i32)
    local.get $3
    i32.const 1305022427
    i32.lt_u
    if
     local.get $0
     f64.promote_f32
     local.tee $1
     f64.const 0.6366197723675814
     f64.mul
     f64.nearest
     local.set $2
     local.get $1
     local.get $2
     f64.const 1.5707963109016418
     f64.mul
     f64.sub
     local.get $2
     f64.const 1.5893254773528196e-08
     f64.mul
     f64.sub
     global.set $~lib/math/rempio2f_y
     local.get $2
     i32.trunc_sat_f64_s
     br $~lib/math/rempio2f|inlined.1
    end
    local.get $3
    i32.const 23
    i32.shr_s
    i32.const 152
    i32.sub
    local.tee $7
    i32.const 63
    i32.and
    i64.extend_i32_s
    local.set $8
    local.get $7
    i32.const 6
    i32.shr_s
    i32.const 3
    i32.shl
    i32.const 1280
    i32.add
    local.tee $7
    i64.load offset=8
    local.set $4
    f64.const 8.515303950216386e-20
    local.get $0
    f64.promote_f32
    f64.copysign
    local.get $3
    i32.const 8388607
    i32.and
    i32.const 8388608
    i32.or
    i64.extend_i32_s
    local.tee $9
    local.get $7
    i64.load
    local.get $8
    i64.shl
    local.get $4
    i64.const 64
    local.get $8
    i64.sub
    i64.shr_u
    i64.or
    i64.mul
    local.get $8
    i64.const 32
    i64.gt_u
    if (result i64)
     local.get $4
     local.get $8
     i64.const 32
     i64.sub
     i64.shl
     local.get $7
     i64.load offset=16
     i64.const 96
     local.get $8
     i64.sub
     i64.shr_u
     i64.or
    else
     local.get $4
     i64.const 32
     local.get $8
     i64.sub
     i64.shr_u
    end
    local.get $9
    i64.mul
    i64.const 32
    i64.shr_u
    i64.add
    local.tee $4
    i64.const 2
    i64.shl
    local.tee $8
    f64.convert_i64_s
    f64.mul
    global.set $~lib/math/rempio2f_y
    i32.const 0
    local.get $4
    i64.const 62
    i64.shr_u
    local.get $8
    i64.const 63
    i64.shr_u
    i64.add
    i32.wrap_i64
    local.tee $3
    i32.sub
    local.get $3
    local.get $5
    select
   end
   local.set $3
   global.get $~lib/math/rempio2f_y
   local.set $1
   local.get $3
   i32.const 1
   i32.and
   if (result f32)
    local.get $1
    local.get $1
    local.get $1
    f64.mul
    local.tee $2
    local.get $1
    f64.mul
    local.tee $1
    local.get $2
    f64.const 0.008333329385889463
    f64.mul
    f64.const -0.16666666641626524
    f64.add
    f64.mul
    f64.add
    local.get $1
    local.get $2
    local.get $2
    f64.mul
    f64.mul
    local.get $2
    f64.const 2.718311493989822e-06
    f64.mul
    f64.const -1.9839334836096632e-04
    f64.add
    f64.mul
    f64.add
    f32.demote_f64
   else
    local.get $1
    local.get $1
    f64.mul
    local.tee $1
    local.get $1
    f64.mul
    local.set $2
    local.get $1
    f64.const -0.499999997251031
    f64.mul
    f64.const 1
    f64.add
    local.get $2
    f64.const 0.04166662332373906
    f64.mul
    f64.add
    local.get $2
    local.get $1
    f64.mul
    local.get $1
    f64.const 2.439044879627741e-05
    f64.mul
    f64.const -0.001388676377460993
    f64.add
    f64.mul
    f64.add
    f32.demote_f64
   end
   local.tee $0
   f32.neg
   local.get $0
   local.get $3
   i32.const 1
   i32.add
   i32.const 2
   i32.and
   select
   return
  end
  local.get $1
  f64.const -0.499999997251031
  f64.mul
  f64.const 1
  f64.add
  local.get $2
  f64.const 0.04166662332373906
  f64.mul
  f64.add
  local.get $2
  local.get $1
  f64.mul
  local.get $1
  f64.const 2.439044879627741e-05
  f64.mul
  f64.const -0.001388676377460993
  f64.add
  f64.mul
  f64.add
  f32.demote_f64
 )
 (func $~lib/staticarray/StaticArray<f32>#__set (param $0 i32) (param $1 i32) (param $2 f32)
  global.get $~lib/memory/__stack_pointer
  i32.const 4
  i32.sub
  global.set $~lib/memory/__stack_pointer
  global.get $~lib/memory/__stack_pointer
  i32.const 1992
  i32.lt_s
  if
   i32.const 34784
   i32.const 34832
   i32.const 1
   i32.const 1
   call $~lib/builtins/abort
   unreachable
  end
  global.get $~lib/memory/__stack_pointer
  i32.const 0
  i32.store
  global.get $~lib/memory/__stack_pointer
  local.get $0
  i32.store
  local.get $1
  local.get $0
  i32.const 20
  i32.sub
  i32.load offset=16
  i32.const 2
  i32.shr_u
  i32.ge_u
  if
   i32.const 1648
   i32.const 1392
   i32.const 93
   i32.const 41
   call $~lib/builtins/abort
   unreachable
  end
  global.get $~lib/memory/__stack_pointer
  local.get $0
  i32.store
  local.get $0
  local.get $1
  i32.const 2
  i32.shl
  i32.add
  local.get $2
  f32.store
  global.get $~lib/memory/__stack_pointer
  i32.const 4
  i32.add
  global.set $~lib/memory/__stack_pointer
 )
 (func $~lib/rt/tlsf/searchBlock (param $0 i32) (param $1 i32) (result i32)
  (local $2 i32)
  local.get $1
  i32.const 256
  i32.lt_u
  if
   local.get $1
   i32.const 4
   i32.shr_u
   local.set $1
  else
   local.get $1
   i32.const 536870910
   i32.lt_u
   if
    local.get $1
    i32.const 1
    i32.const 27
    local.get $1
    i32.clz
    i32.sub
    i32.shl
    i32.add
    i32.const 1
    i32.sub
    local.set $1
   end
   local.get $1
   i32.const 31
   local.get $1
   i32.clz
   i32.sub
   local.tee $2
   i32.const 4
   i32.sub
   i32.shr_u
   i32.const 16
   i32.xor
   local.set $1
   local.get $2
   i32.const 7
   i32.sub
   local.set $2
  end
  local.get $1
  i32.const 16
  i32.lt_u
  local.get $2
  i32.const 23
  i32.lt_u
  i32.and
  i32.eqz
  if
   i32.const 0
   i32.const 1792
   i32.const 334
   i32.const 14
   call $~lib/builtins/abort
   unreachable
  end
  local.get $0
  local.get $2
  i32.const 2
  i32.shl
  i32.add
  i32.load offset=4
  i32.const -1
  local.get $1
  i32.shl
  i32.and
  local.tee $1
  if (result i32)
   local.get $0
   local.get $1
   i32.ctz
   local.get $2
   i32.const 4
   i32.shl
   i32.add
   i32.const 2
   i32.shl
   i32.add
   i32.load offset=96
  else
   local.get $0
   i32.load
   i32.const -1
   local.get $2
   i32.const 1
   i32.add
   i32.shl
   i32.and
   local.tee $1
   if (result i32)
    local.get $0
    local.get $1
    i32.ctz
    local.tee $1
    i32.const 2
    i32.shl
    i32.add
    i32.load offset=4
    local.tee $2
    i32.eqz
    if
     i32.const 0
     i32.const 1792
     i32.const 347
     i32.const 18
     call $~lib/builtins/abort
     unreachable
    end
    local.get $0
    local.get $2
    i32.ctz
    local.get $1
    i32.const 4
    i32.shl
    i32.add
    i32.const 2
    i32.shl
    i32.add
    i32.load offset=96
   else
    i32.const 0
   end
  end
 )
 (func $~lib/rt/tlsf/initialize
  (local $0 i32)
  (local $1 i32)
  memory.size
  local.tee $1
  i32.const 0
  i32.le_s
  if (result i32)
   i32.const 1
   local.get $1
   i32.sub
   memory.grow
   i32.const 0
   i32.lt_s
  else
   i32.const 0
  end
  if
   unreachable
  end
  i32.const 34768
  i32.const 0
  i32.store
  i32.const 36336
  i32.const 0
  i32.store
  loop $for-loop|0
   local.get $0
   i32.const 23
   i32.lt_u
   if
    local.get $0
    i32.const 2
    i32.shl
    i32.const 34768
    i32.add
    i32.const 0
    i32.store offset=4
    i32.const 0
    local.set $1
    loop $for-loop|1
     local.get $1
     i32.const 16
     i32.lt_u
     if
      local.get $0
      i32.const 4
      i32.shl
      local.get $1
      i32.add
      i32.const 2
      i32.shl
      i32.const 34768
      i32.add
      i32.const 0
      i32.store offset=96
      local.get $1
      i32.const 1
      i32.add
      local.set $1
      br $for-loop|1
     end
    end
    local.get $0
    i32.const 1
    i32.add
    local.set $0
    br $for-loop|0
   end
  end
  i32.const 34768
  i32.const 36340
  memory.size
  i64.extend_i32_s
  i64.const 16
  i64.shl
  call $~lib/rt/tlsf/addMemory
  i32.const 34768
  global.set $~lib/rt/tlsf/ROOT
 )
 (func $~lib/rt/tlsf/addMemory (param $0 i32) (param $1 i32) (param $2 i64)
  (local $3 i32)
  (local $4 i32)
  (local $5 i32)
  local.get $2
  local.get $1
  i64.extend_i32_u
  i64.lt_u
  if
   i32.const 0
   i32.const 1792
   i32.const 382
   i32.const 14
   call $~lib/builtins/abort
   unreachable
  end
  local.get $1
  i32.const 19
  i32.add
  i32.const -16
  i32.and
  i32.const 4
  i32.sub
  local.set $1
  local.get $0
  i32.load offset=1568
  local.tee $3
  if
   local.get $3
   i32.const 4
   i32.add
   local.get $1
   i32.gt_u
   if
    i32.const 0
    i32.const 1792
    i32.const 389
    i32.const 16
    call $~lib/builtins/abort
    unreachable
   end
   local.get $3
   local.get $1
   i32.const 16
   i32.sub
   local.tee $5
   i32.eq
   if
    local.get $3
    i32.load
    local.set $4
    local.get $5
    local.set $1
   end
  else
   local.get $0
   i32.const 1572
   i32.add
   local.get $1
   i32.gt_u
   if
    i32.const 0
    i32.const 1792
    i32.const 402
    i32.const 5
    call $~lib/builtins/abort
    unreachable
   end
  end
  local.get $2
  i32.wrap_i64
  i32.const -16
  i32.and
  local.get $1
  i32.sub
  local.tee $3
  i32.const 20
  i32.lt_u
  if
   return
  end
  local.get $1
  local.get $4
  i32.const 2
  i32.and
  local.get $3
  i32.const 8
  i32.sub
  local.tee $3
  i32.const 1
  i32.or
  i32.or
  i32.store
  local.get $1
  i32.const 0
  i32.store offset=4
  local.get $1
  i32.const 0
  i32.store offset=8
  local.get $1
  i32.const 4
  i32.add
  local.get $3
  i32.add
  local.tee $3
  i32.const 2
  i32.store
  local.get $0
  local.get $3
  i32.store offset=1568
  local.get $0
  local.get $1
  call $~lib/rt/tlsf/insertBlock
 )
 (func $~lib/rt/itcms/visitRoots
  (local $0 i32)
  (local $1 i32)
  i32.const 1648
  call $~lib/rt/itcms/__visit
  i32.const 1344
  call $~lib/rt/itcms/__visit
  i32.const 1456
  call $~lib/rt/itcms/__visit
  i32.const 1856
  call $~lib/rt/itcms/__visit
  i32.const 1920
  call $~lib/rt/itcms/__visit
  global.get $~lib/rt/itcms/pinSpace
  local.tee $1
  i32.load offset=4
  i32.const -4
  i32.and
  local.set $0
  loop $while-continue|0
   local.get $0
   local.get $1
   i32.ne
   if
    local.get $0
    i32.load offset=4
    i32.const 3
    i32.and
    i32.const 3
    i32.ne
    if
     i32.const 0
     i32.const 1520
     i32.const 160
     i32.const 16
     call $~lib/builtins/abort
     unreachable
    end
    local.get $0
    i32.const 20
    i32.add
    call $~lib/rt/__visit_members
    local.get $0
    i32.load offset=4
    i32.const -4
    i32.and
    local.set $0
    br $while-continue|0
   end
  end
 )
 (func $~lib/rt/itcms/__new (param $0 i32) (param $1 i32) (result i32)
  (local $2 i32)
  (local $3 i32)
  (local $4 i32)
  (local $5 i32)
  (local $6 i32)
  local.get $0
  i32.const 1073741804
  i32.ge_u
  if
   i32.const 1456
   i32.const 1520
   i32.const 261
   i32.const 31
   call $~lib/builtins/abort
   unreachable
  end
  global.get $~lib/rt/itcms/total
  global.get $~lib/rt/itcms/threshold
  i32.ge_u
  if
   block $__inlined_func$~lib/rt/itcms/interrupt$69
    i32.const 2048
    local.set $2
    loop $do-loop|0
     local.get $2
     call $~lib/rt/itcms/step
     i32.sub
     local.set $2
     global.get $~lib/rt/itcms/state
     i32.eqz
     if
      global.get $~lib/rt/itcms/total
      i32.const 1
      i32.shl
      i32.const 1024
      i32.add
      global.set $~lib/rt/itcms/threshold
      br $__inlined_func$~lib/rt/itcms/interrupt$69
     end
     local.get $2
     i32.const 0
     i32.gt_s
     br_if $do-loop|0
    end
    global.get $~lib/rt/itcms/total
    global.get $~lib/rt/itcms/total
    global.get $~lib/rt/itcms/threshold
    i32.sub
    i32.const 1024
    i32.lt_u
    i32.const 10
    i32.shl
    i32.add
    global.set $~lib/rt/itcms/threshold
   end
  end
  global.get $~lib/rt/tlsf/ROOT
  i32.eqz
  if
   call $~lib/rt/tlsf/initialize
  end
  global.get $~lib/rt/tlsf/ROOT
  local.set $4
  local.get $0
  i32.const 16
  i32.add
  local.tee $2
  i32.const 1073741820
  i32.gt_u
  if
   i32.const 1456
   i32.const 1792
   i32.const 461
   i32.const 29
   call $~lib/builtins/abort
   unreachable
  end
  local.get $4
  local.get $2
  i32.const 12
  i32.le_u
  if (result i32)
   i32.const 12
  else
   local.get $2
   i32.const 19
   i32.add
   i32.const -16
   i32.and
   i32.const 4
   i32.sub
  end
  local.tee $5
  call $~lib/rt/tlsf/searchBlock
  local.tee $2
  i32.eqz
  if
   local.get $5
   i32.const 256
   i32.ge_u
   if (result i32)
    local.get $5
    i32.const 536870910
    i32.lt_u
    if (result i32)
     local.get $5
     i32.const 1
     i32.const 27
     local.get $5
     i32.clz
     i32.sub
     i32.shl
     i32.add
     i32.const 1
     i32.sub
    else
     local.get $5
    end
   else
    local.get $5
   end
   i32.const 4
   local.get $4
   i32.load offset=1568
   memory.size
   local.tee $2
   i32.const 16
   i32.shl
   i32.const 4
   i32.sub
   i32.ne
   i32.shl
   i32.add
   i32.const 65535
   i32.add
   i32.const -65536
   i32.and
   i32.const 16
   i32.shr_u
   local.set $3
   local.get $2
   local.get $3
   local.get $2
   local.get $3
   i32.gt_s
   select
   memory.grow
   i32.const 0
   i32.lt_s
   if
    local.get $3
    memory.grow
    i32.const 0
    i32.lt_s
    if
     unreachable
    end
   end
   local.get $4
   local.get $2
   i32.const 16
   i32.shl
   memory.size
   i64.extend_i32_s
   i64.const 16
   i64.shl
   call $~lib/rt/tlsf/addMemory
   local.get $4
   local.get $5
   call $~lib/rt/tlsf/searchBlock
   local.tee $2
   i32.eqz
   if
    i32.const 0
    i32.const 1792
    i32.const 499
    i32.const 16
    call $~lib/builtins/abort
    unreachable
   end
  end
  local.get $5
  local.get $2
  i32.load
  i32.const -4
  i32.and
  i32.gt_u
  if
   i32.const 0
   i32.const 1792
   i32.const 501
   i32.const 14
   call $~lib/builtins/abort
   unreachable
  end
  local.get $4
  local.get $2
  call $~lib/rt/tlsf/removeBlock
  local.get $2
  i32.load
  local.set $6
  local.get $5
  i32.const 4
  i32.add
  i32.const 15
  i32.and
  if
   i32.const 0
   i32.const 1792
   i32.const 361
   i32.const 14
   call $~lib/builtins/abort
   unreachable
  end
  local.get $6
  i32.const -4
  i32.and
  local.get $5
  i32.sub
  local.tee $3
  i32.const 16
  i32.ge_u
  if
   local.get $2
   local.get $5
   local.get $6
   i32.const 2
   i32.and
   i32.or
   i32.store
   local.get $2
   i32.const 4
   i32.add
   local.get $5
   i32.add
   local.tee $5
   local.get $3
   i32.const 4
   i32.sub
   i32.const 1
   i32.or
   i32.store
   local.get $4
   local.get $5
   call $~lib/rt/tlsf/insertBlock
  else
   local.get $2
   local.get $6
   i32.const -2
   i32.and
   i32.store
   local.get $2
   i32.const 4
   i32.add
   local.get $2
   i32.load
   i32.const -4
   i32.and
   i32.add
   local.tee $3
   local.get $3
   i32.load
   i32.const -3
   i32.and
   i32.store
  end
  local.get $2
  local.get $1
  i32.store offset=12
  local.get $2
  local.get $0
  i32.store offset=16
  global.get $~lib/rt/itcms/fromSpace
  local.tee $1
  i32.load offset=8
  local.set $3
  local.get $2
  local.get $1
  global.get $~lib/rt/itcms/white
  i32.or
  i32.store offset=4
  local.get $2
  local.get $3
  i32.store offset=8
  local.get $3
  local.get $2
  local.get $3
  i32.load offset=4
  i32.const 3
  i32.and
  i32.or
  i32.store offset=4
  local.get $1
  local.get $2
  i32.store offset=8
  global.get $~lib/rt/itcms/total
  local.get $2
  i32.load
  i32.const -4
  i32.and
  i32.const 4
  i32.add
  i32.add
  global.set $~lib/rt/itcms/total
  local.get $2
  i32.const 20
  i32.add
  local.tee $1
  i32.const 0
  local.get $0
  memory.fill
  local.get $1
 )
 (func $~lib/rt/itcms/Object#makeGray (param $0 i32)
  (local $1 i32)
  (local $2 i32)
  (local $3 i32)
  local.get $0
  global.get $~lib/rt/itcms/iter
  i32.eq
  if
   local.get $0
   i32.load offset=8
   local.tee $1
   i32.eqz
   if
    i32.const 0
    i32.const 1520
    i32.const 148
    i32.const 30
    call $~lib/builtins/abort
    unreachable
   end
   local.get $1
   global.set $~lib/rt/itcms/iter
  end
  local.get $0
  call $~lib/rt/itcms/Object#unlink
  global.get $~lib/rt/itcms/toSpace
  local.set $1
  local.get $0
  i32.load offset=12
  local.tee $2
  i32.const 2
  i32.le_u
  if (result i32)
   i32.const 1
  else
   local.get $2
   i32.const 1968
   i32.load
   i32.gt_u
   if
    i32.const 1648
    i32.const 1712
    i32.const 21
    i32.const 28
    call $~lib/builtins/abort
    unreachable
   end
   local.get $2
   i32.const 2
   i32.shl
   i32.const 1972
   i32.add
   i32.load
   i32.const 32
   i32.and
  end
  local.set $3
  local.get $1
  i32.load offset=8
  local.set $2
  local.get $0
  global.get $~lib/rt/itcms/white
  i32.eqz
  i32.const 2
  local.get $3
  select
  local.get $1
  i32.or
  i32.store offset=4
  local.get $0
  local.get $2
  i32.store offset=8
  local.get $2
  local.get $0
  local.get $2
  i32.load offset=4
  i32.const 3
  i32.and
  i32.or
  i32.store offset=4
  local.get $1
  local.get $0
  i32.store offset=8
 )
 (func $~start
  memory.size
  i32.const 16
  i32.shl
  i32.const 34760
  i32.sub
  i32.const 1
  i32.shr_u
  global.set $~lib/rt/itcms/threshold
  i32.const 1572
  i32.const 1568
  i32.store
  i32.const 1576
  i32.const 1568
  i32.store
  i32.const 1568
  global.set $~lib/rt/itcms/pinSpace
  i32.const 1604
  i32.const 1600
  i32.store
  i32.const 1608
  i32.const 1600
  i32.store
  i32.const 1600
  global.set $~lib/rt/itcms/toSpace
  i32.const 1748
  i32.const 1744
  i32.store
  i32.const 1752
  i32.const 1744
  i32.store
  i32.const 1744
  global.set $~lib/rt/itcms/fromSpace
 )
 (func $~lib/rt/itcms/__unpin (param $0 i32)
  (local $1 i32)
  (local $2 i32)
  local.get $0
  i32.eqz
  if
   return
  end
  local.get $0
  i32.const 20
  i32.sub
  local.tee $1
  i32.load offset=4
  i32.const 3
  i32.and
  i32.const 3
  i32.ne
  if
   i32.const 1920
   i32.const 1520
   i32.const 352
   i32.const 5
   call $~lib/builtins/abort
   unreachable
  end
  global.get $~lib/rt/itcms/state
  i32.const 1
  i32.eq
  if
   local.get $1
   call $~lib/rt/itcms/Object#makeGray
  else
   local.get $1
   call $~lib/rt/itcms/Object#unlink
   global.get $~lib/rt/itcms/fromSpace
   local.tee $0
   i32.load offset=8
   local.set $2
   local.get $1
   local.get $0
   global.get $~lib/rt/itcms/white
   i32.or
   i32.store offset=4
   local.get $1
   local.get $2
   i32.store offset=8
   local.get $2
   local.get $1
   local.get $2
   i32.load offset=4
   i32.const 3
   i32.and
   i32.or
   i32.store offset=4
   local.get $0
   local.get $1
   i32.store offset=8
  end
 )
 (func $~lib/rt/itcms/__pin (param $0 i32) (result i32)
  (local $1 i32)
  (local $2 i32)
  (local $3 i32)
  local.get $0
  if
   local.get $0
   i32.const 20
   i32.sub
   local.tee $1
   i32.load offset=4
   i32.const 3
   i32.and
   i32.const 3
   i32.eq
   if
    i32.const 1856
    i32.const 1520
    i32.const 338
    i32.const 7
    call $~lib/builtins/abort
    unreachable
   end
   local.get $1
   call $~lib/rt/itcms/Object#unlink
   global.get $~lib/rt/itcms/pinSpace
   local.tee $3
   i32.load offset=8
   local.set $2
   local.get $1
   local.get $3
   i32.const 3
   i32.or
   i32.store offset=4
   local.get $1
   local.get $2
   i32.store offset=8
   local.get $2
   local.get $1
   local.get $2
   i32.load offset=4
   i32.const 3
   i32.and
   i32.or
   i32.store offset=4
   local.get $3
   local.get $1
   i32.store offset=8
  end
  local.get $0
 )
 (func $~lib/rt/itcms/__collect
  global.get $~lib/rt/itcms/state
  i32.const 0
  i32.gt_s
  if
   loop $while-continue|0
    global.get $~lib/rt/itcms/state
    if
     call $~lib/rt/itcms/step
     drop
     br $while-continue|0
    end
   end
  end
  call $~lib/rt/itcms/step
  drop
  loop $while-continue|1
   global.get $~lib/rt/itcms/state
   if
    call $~lib/rt/itcms/step
    drop
    br $while-continue|1
   end
  end
  global.get $~lib/rt/itcms/total
  i64.extend_i32_u
  i64.const 200
  i64.mul
  i64.const 100
  i64.div_u
  i32.wrap_i64
  i32.const 1024
  i32.add
  global.set $~lib/rt/itcms/threshold
 )
 (func $wasm/kokoro_simd/sineGenFP32 (param $0 i32) (param $1 i32) (param $2 f32) (param $3 i32) (param $4 i32) (param $5 f32) (param $6 i32) (param $7 f32) (param $8 f32)
  (local $9 f32)
  (local $10 f32)
  (local $11 i32)
  (local $12 i32)
  (local $13 i32)
  (local $14 f32)
  (local $15 f32)
  (local $16 i32)
  (local $17 f32)
  global.get $~lib/memory/__stack_pointer
  i32.const 8
  i32.sub
  global.set $~lib/memory/__stack_pointer
  block $folding-inner0
   global.get $~lib/memory/__stack_pointer
   i32.const 1992
   i32.lt_s
   br_if $folding-inner0
   global.get $~lib/memory/__stack_pointer
   i64.const 0
   i64.store
   global.get $~lib/memory/__stack_pointer
   global.get $~lib/memory/__stack_pointer
   i32.const 4
   i32.sub
   global.set $~lib/memory/__stack_pointer
   global.get $~lib/memory/__stack_pointer
   i32.const 1992
   i32.lt_s
   br_if $folding-inner0
   i32.const 16
   local.get $6
   local.get $6
   i32.const 16
   i32.ge_s
   select
   local.set $13
   global.get $~lib/memory/__stack_pointer
   i32.const 0
   i32.store
   global.get $~lib/memory/__stack_pointer
   i32.const 64
   i32.const 4
   call $~lib/rt/itcms/__new
   local.tee $11
   i32.store
   global.get $~lib/memory/__stack_pointer
   i32.const 4
   i32.add
   global.set $~lib/memory/__stack_pointer
   local.get $11
   i32.store
   i32.const 0
   local.set $6
   loop $for-loop|0
    local.get $6
    local.get $13
    i32.lt_s
    if
     global.get $~lib/memory/__stack_pointer
     local.get $11
     i32.store offset=4
     local.get $11
     local.get $6
     f32.const 0
     call $~lib/staticarray/StaticArray<f32>#__set
     local.get $6
     i32.const 1
     i32.add
     local.set $6
     br $for-loop|0
    end
   end
   loop $for-loop|1
    local.get $4
    local.get $12
    i32.gt_s
    if
     f32.const 1
     f32.const 0
     local.get $0
     local.get $12
     i32.const 2
     i32.shl
     i32.add
     f32.load
     local.tee $14
     local.get $8
     f32.gt
     select
     local.set $15
     local.get $2
     local.set $10
     i32.const 0
     local.set $6
     loop $for-loop|2
      local.get $6
      local.get $13
      i32.lt_s
      if
       local.get $14
       local.get $6
       i32.const 1
       i32.add
       f32.convert_i32_s
       f32.mul
       local.get $5
       f32.div
       local.tee $9
       local.get $9
       f32.trunc
       f32.sub
       local.get $9
       f32.copysign
       local.set $9
       global.get $~lib/memory/__stack_pointer
       local.get $11
       i32.store offset=4
       global.get $~lib/memory/__stack_pointer
       i32.const 4
       i32.sub
       global.set $~lib/memory/__stack_pointer
       global.get $~lib/memory/__stack_pointer
       i32.const 1992
       i32.lt_s
       br_if $folding-inner0
       global.get $~lib/memory/__stack_pointer
       i32.const 0
       i32.store
       global.get $~lib/memory/__stack_pointer
       local.get $11
       i32.store
       local.get $6
       local.get $11
       i32.const 20
       i32.sub
       i32.load offset=16
       i32.const 2
       i32.shr_u
       i32.ge_u
       if
        i32.const 1648
        i32.const 1392
        i32.const 78
        i32.const 41
        call $~lib/builtins/abort
        unreachable
       end
       local.get $11
       local.get $6
       i32.const 2
       i32.shl
       i32.add
       f32.load
       global.get $~lib/memory/__stack_pointer
       i32.const 4
       i32.add
       global.set $~lib/memory/__stack_pointer
       global.get $~lib/memory/__stack_pointer
       local.get $11
       i32.store offset=4
       local.get $9
       f32.add
       local.tee $9
       f32.const 1
       f32.ge
       if
        local.get $9
        local.get $9
        f32.floor
        f32.sub
        local.set $9
       end
       local.get $11
       local.get $6
       local.get $9
       call $~lib/staticarray/StaticArray<f32>#__set
       local.get $10
       local.get $9
       f32.const 6.2831854820251465
       f32.mul
       call $~lib/math/NativeMathf.sin
       local.get $7
       f32.mul
       local.get $15
       f32.mul
       local.get $1
       local.get $6
       i32.const 2
       i32.shl
       i32.add
       f32.load
       f32.mul
       f32.add
       local.set $10
       local.get $6
       i32.const 1
       i32.add
       local.set $6
       br $for-loop|2
      end
     end
     local.get $3
     local.get $12
     i32.const 2
     i32.shl
     i32.add
     local.get $10
     call $~lib/math/NativeMathf.tanh
     f32.store
     local.get $12
     i32.const 1
     i32.add
     local.set $12
     br $for-loop|1
    end
   end
   global.get $~lib/memory/__stack_pointer
   i32.const 8
   i32.add
   global.set $~lib/memory/__stack_pointer
   return
  end
  i32.const 34784
  i32.const 34832
  i32.const 1
  i32.const 1
  call $~lib/builtins/abort
  unreachable
 )
 (func $wasm/kokoro_simd/linearF32Simd (param $0 i32) (param $1 i32) (param $2 i32) (param $3 i32) (param $4 i32) (param $5 i32) (param $6 i32)
  (local $7 i32)
  (local $8 v128)
  (local $9 i32)
  (local $10 i32)
  (local $11 f32)
  (local $12 i32)
  (local $13 i32)
  (local $14 i32)
  (local $15 i32)
  (local $16 i32)
  (local $17 i32)
  (local $18 i32)
  (local $19 i32)
  (local $20 i32)
  local.get $5
  i32.const 2
  i32.shl
  local.set $12
  local.get $6
  i32.const 2
  i32.shl
  local.set $15
  loop $for-loop|0
   local.get $4
   local.get $10
   i32.gt_s
   if
    local.get $0
    local.get $10
    local.get $12
    i32.mul
    i32.add
    local.set $13
    local.get $3
    local.get $10
    local.get $15
    i32.mul
    i32.add
    local.set $16
    i32.const 0
    local.set $9
    loop $for-loop|1
     local.get $6
     local.get $9
     i32.gt_s
     if
      local.get $9
      i32.const 2
      i32.shl
      local.tee $17
      local.get $16
      i32.add
      local.get $1
      local.get $9
      local.get $12
      i32.mul
      i32.add
      local.set $14
      i32.const 0
      local.set $7
      v128.const i32x4 0x00000000 0x00000000 0x00000000 0x00000000
      local.set $8
      local.get $5
      i32.const 3
      i32.sub
      local.set $20
      loop $while-continue|0
       local.get $7
       local.get $20
       i32.lt_s
       if
        local.get $8
        local.get $7
        i32.const 2
        i32.shl
        local.tee $19
        local.get $13
        i32.add
        v128.load
        local.get $14
        local.get $19
        i32.add
        v128.load
        f32x4.mul
        f32x4.add
        local.set $8
        local.get $7
        i32.const 4
        i32.add
        local.set $7
        br $while-continue|0
       end
      end
      local.get $8
      f32x4.extract_lane 0
      local.get $8
      f32x4.extract_lane 1
      f32.add
      local.get $8
      f32x4.extract_lane 2
      f32.add
      local.get $8
      f32x4.extract_lane 3
      f32.add
      local.set $11
      loop $while-continue|1
       local.get $5
       local.get $7
       i32.gt_s
       if
        local.get $11
        local.get $7
        i32.const 2
        i32.shl
        local.tee $19
        local.get $13
        i32.add
        f32.load
        local.get $14
        local.get $19
        i32.add
        f32.load
        f32.mul
        f32.add
        local.set $11
        local.get $7
        i32.const 1
        i32.add
        local.set $7
        br $while-continue|1
       end
      end
      local.get $11
      local.get $2
      if (result f32)
       local.get $2
       local.get $17
       i32.add
       f32.load
      else
       f32.const 0
      end
      f32.add
      f32.store
      local.get $9
      i32.const 1
      i32.add
      local.set $9
      br $for-loop|1
     end
    end
    local.get $10
    i32.const 1
    i32.add
    local.set $10
    br $for-loop|0
   end
  end
 )
 (func $wasm/kokoro_simd/istft20FP32 (param $0 i32) (param $1 i32) (param $2 i32) (param $3 i32) (param $4 i32) (result i32)
  (local $5 i32)
  (local $6 i32)
  (local $7 f32)
  (local $8 i32)
  (local $9 i32)
  (local $10 i32)
  (local $11 f32)
  (local $12 f32)
  (local $13 f32)
  (local $14 i32)
  (local $15 f32)
  local.get $4
  i32.const 5
  i32.mul
  i32.const 15
  i32.add
  local.set $9
  loop $for-loop|0
   local.get $5
   local.get $9
   i32.lt_s
   if
    local.get $5
    i32.const 2
    i32.shl
    local.tee $6
    local.get $2
    i32.add
    f32.const 0
    f32.store
    local.get $3
    local.get $6
    i32.add
    f32.const 0
    f32.store
    local.get $5
    i32.const 1
    i32.add
    local.set $5
    br $for-loop|0
   end
  end
  loop $for-loop|1
   local.get $4
   local.get $8
   i32.gt_s
   if
    local.get $8
    i32.const 5
    i32.mul
    local.set $10
    i32.const 0
    local.set $6
    loop $for-loop|2
     local.get $6
     i32.const 20
     i32.lt_s
     if
      f32.const 1
      local.get $6
      f32.convert_i32_s
      f32.const 6.2831854820251465
      f32.mul
      f32.const 20
      f32.div
      call $~lib/math/NativeMathf.cos
      f32.sub
      f32.const 0.5
      f32.mul
      local.set $12
      f32.const 0
      local.set $7
      i32.const 0
      local.set $5
      loop $for-loop|3
       local.get $5
       i32.const 11
       i32.lt_s
       if
        local.get $4
        local.get $5
        i32.mul
        local.get $8
        i32.add
        i32.const 2
        i32.shl
        local.tee $14
        local.get $0
        i32.add
        f32.load
        local.tee $15
        local.get $1
        local.get $14
        i32.add
        f32.load
        local.tee $13
        call $~lib/math/NativeMathf.cos
        f32.mul
        local.set $11
        local.get $15
        local.get $13
        call $~lib/math/NativeMathf.sin
        f32.mul
        local.set $13
        local.get $7
        f32.const 1
        f32.const 2
        local.get $5
        i32.eqz
        local.get $5
        i32.const 10
        i32.eq
        i32.or
        select
        local.get $11
        local.get $5
        local.get $6
        i32.mul
        f32.convert_i32_s
        f32.const 6.2831854820251465
        f32.mul
        f32.const 20
        f32.div
        local.tee $7
        call $~lib/math/NativeMathf.cos
        f32.mul
        local.get $13
        local.get $7
        call $~lib/math/NativeMathf.sin
        f32.mul
        f32.sub
        f32.mul
        f32.add
        local.set $7
        local.get $5
        i32.const 1
        i32.add
        local.set $5
        br $for-loop|3
       end
      end
      local.get $6
      local.get $10
      i32.add
      i32.const 2
      i32.shl
      local.tee $5
      local.get $2
      i32.add
      local.tee $14
      local.get $14
      f32.load
      local.get $7
      f32.const 0.05000000074505806
      f32.mul
      local.get $12
      f32.mul
      f32.add
      f32.store
      local.get $3
      local.get $5
      i32.add
      local.tee $5
      local.get $5
      f32.load
      local.get $12
      local.get $12
      f32.mul
      f32.add
      f32.store
      local.get $6
      i32.const 1
      i32.add
      local.set $6
      br $for-loop|2
     end
    end
    local.get $8
    i32.const 1
    i32.add
    local.set $8
    br $for-loop|1
   end
  end
  i32.const 0
  local.set $0
  loop $for-loop|4
   local.get $0
   local.get $9
   i32.lt_s
   if
    local.get $0
    i32.const 2
    i32.shl
    local.tee $1
    local.get $3
    i32.add
    f32.load
    local.tee $7
    f32.const 9.999999974752427e-07
    f32.gt
    if
     local.get $1
     local.get $2
     i32.add
     local.tee $1
     local.get $1
     f32.load
     local.get $7
     f32.div
     f32.store
    end
    local.get $0
    i32.const 1
    i32.add
    local.set $0
    br $for-loop|4
   end
  end
  local.get $9
 )
 (func $wasm/kokoro_simd/dotF32Simd (param $0 i32) (param $1 i32) (param $2 i32) (result f32)
  (local $3 i32)
  (local $4 v128)
  (local $5 f32)
  (local $6 i32)
  (local $7 i32)
  local.get $2
  i32.const 3
  i32.sub
  local.set $7
  loop $while-continue|0
   local.get $3
   local.get $7
   i32.lt_s
   if
    local.get $4
    local.get $3
    i32.const 2
    i32.shl
    local.tee $6
    local.get $0
    i32.add
    v128.load
    local.get $1
    local.get $6
    i32.add
    v128.load
    f32x4.mul
    f32x4.add
    local.set $4
    local.get $3
    i32.const 4
    i32.add
    local.set $3
    br $while-continue|0
   end
  end
  local.get $4
  f32x4.extract_lane 0
  local.get $4
  f32x4.extract_lane 1
  f32.add
  local.get $4
  f32x4.extract_lane 2
  f32.add
  local.get $4
  f32x4.extract_lane 3
  f32.add
  local.set $5
  loop $while-continue|1
   local.get $2
   local.get $3
   i32.gt_s
   if
    local.get $5
    local.get $3
    i32.const 2
    i32.shl
    local.tee $6
    local.get $0
    i32.add
    f32.load
    local.get $1
    local.get $6
    i32.add
    f32.load
    f32.mul
    f32.add
    local.set $5
    local.get $3
    i32.const 1
    i32.add
    local.set $3
    br $while-continue|1
   end
  end
  local.get $5
 )
 (func $wasm/kokoro_simd/convTranspose1dF32 (param $0 i32) (param $1 i32) (param $2 i32) (param $3 i32) (param $4 i32) (param $5 i32) (param $6 i32) (param $7 i32) (param $8 i32) (param $9 i32) (result i32)
  (local $10 i32)
  (local $11 i32)
  (local $12 i32)
  (local $13 i32)
  (local $14 f32)
  (local $15 i32)
  (local $16 i32)
  (local $17 i32)
  (local $18 i32)
  (local $19 i32)
  local.get $6
  i32.const 1
  i32.sub
  local.get $8
  i32.mul
  local.get $9
  i32.const 1
  i32.shl
  i32.sub
  local.get $7
  i32.add
  local.set $12
  loop $for-loop|0
   local.get $5
   local.get $10
   i32.gt_s
   if
    local.get $2
    if (result f32)
     local.get $2
     local.get $10
     i32.const 2
     i32.shl
     i32.add
     f32.load
    else
     f32.const 0
    end
    local.set $14
    local.get $3
    local.get $10
    local.get $12
    i32.mul
    i32.const 2
    i32.shl
    i32.add
    local.set $15
    i32.const 0
    local.set $11
    loop $for-loop|1
     local.get $11
     local.get $12
     i32.lt_s
     if
      local.get $15
      local.get $11
      i32.const 2
      i32.shl
      i32.add
      local.get $14
      f32.store
      local.get $11
      i32.const 1
      i32.add
      local.set $11
      br $for-loop|1
     end
    end
    local.get $10
    i32.const 1
    i32.add
    local.set $10
    br $for-loop|0
   end
  end
  loop $for-loop|2
   local.get $4
   local.get $13
   i32.gt_s
   if
    local.get $0
    local.get $6
    local.get $13
    i32.mul
    i32.const 2
    i32.shl
    i32.add
    local.set $18
    i32.const 0
    local.set $2
    loop $for-loop|3
     local.get $2
     local.get $5
     i32.lt_s
     if
      local.get $1
      local.get $5
      local.get $13
      i32.mul
      local.get $2
      i32.add
      local.get $7
      i32.mul
      i32.const 2
      i32.shl
      i32.add
      local.set $15
      local.get $3
      local.get $2
      local.get $12
      i32.mul
      i32.const 2
      i32.shl
      i32.add
      local.set $16
      i32.const 0
      local.set $10
      loop $for-loop|4
       local.get $6
       local.get $10
       i32.gt_s
       if
        local.get $18
        local.get $10
        i32.const 2
        i32.shl
        i32.add
        f32.load
        local.set $14
        local.get $8
        local.get $10
        i32.mul
        local.get $9
        i32.sub
        local.set $17
        i32.const 0
        local.set $11
        loop $for-loop|5
         local.get $7
         local.get $11
         i32.gt_s
         if
          local.get $11
          local.get $17
          i32.add
          local.tee $19
          local.get $12
          i32.lt_s
          local.get $19
          i32.const 0
          i32.ge_s
          i32.and
          if
           local.get $16
           local.get $19
           i32.const 2
           i32.shl
           i32.add
           local.tee $19
           local.get $19
           f32.load
           local.get $14
           local.get $15
           local.get $11
           i32.const 2
           i32.shl
           i32.add
           f32.load
           f32.mul
           f32.add
           f32.store
          end
          local.get $11
          i32.const 1
          i32.add
          local.set $11
          br $for-loop|5
         end
        end
        local.get $10
        i32.const 1
        i32.add
        local.set $10
        br $for-loop|4
       end
      end
      local.get $2
      i32.const 1
      i32.add
      local.set $2
      br $for-loop|3
     end
    end
    local.get $13
    i32.const 1
    i32.add
    local.set $13
    br $for-loop|2
   end
  end
  local.get $12
 )
 (func $wasm/kokoro_simd/conv1dF32 (param $0 i32) (param $1 i32) (param $2 i32) (param $3 i32) (param $4 i32) (param $5 i32) (param $6 i32) (param $7 i32) (param $8 i32) (param $9 i32)
  (local $10 f32)
  (local $11 f32)
  (local $12 i32)
  (local $13 i32)
  (local $14 i32)
  (local $15 i32)
  (local $16 i32)
  (local $17 i32)
  (local $18 i32)
  (local $19 i32)
  loop $for-loop|0
   local.get $5
   local.get $12
   i32.gt_s
   if
    local.get $2
    if (result f32)
     local.get $2
     local.get $12
     i32.const 2
     i32.shl
     i32.add
     f32.load
    else
     f32.const 0
    end
    local.set $11
    local.get $3
    local.get $6
    local.get $12
    i32.mul
    i32.const 2
    i32.shl
    i32.add
    local.set $17
    i32.const 0
    local.set $13
    loop $for-loop|1
     local.get $6
     local.get $13
     i32.gt_s
     if
      local.get $11
      local.set $10
      i32.const 0
      local.set $14
      loop $for-loop|2
       local.get $4
       local.get $14
       i32.gt_s
       if
        local.get $0
        local.get $6
        local.get $14
        i32.mul
        i32.const 2
        i32.shl
        i32.add
        local.set $18
        local.get $1
        local.get $4
        local.get $12
        i32.mul
        local.get $14
        i32.add
        local.get $7
        i32.mul
        i32.const 2
        i32.shl
        i32.add
        local.set $19
        i32.const 0
        local.set $15
        loop $for-loop|3
         local.get $7
         local.get $15
         i32.gt_s
         if
          local.get $13
          local.get $8
          local.get $15
          i32.mul
          i32.add
          local.get $9
          i32.sub
          local.tee $16
          local.get $6
          i32.lt_s
          local.get $16
          i32.const 0
          i32.ge_s
          i32.and
          if
           local.get $10
           local.get $18
           local.get $16
           i32.const 2
           i32.shl
           i32.add
           f32.load
           local.get $19
           local.get $15
           i32.const 2
           i32.shl
           i32.add
           f32.load
           f32.mul
           f32.add
           local.set $10
          end
          local.get $15
          i32.const 1
          i32.add
          local.set $15
          br $for-loop|3
         end
        end
        local.get $14
        i32.const 1
        i32.add
        local.set $14
        br $for-loop|2
       end
      end
      local.get $17
      local.get $13
      i32.const 2
      i32.shl
      i32.add
      local.get $10
      f32.store
      local.get $13
      i32.const 1
      i32.add
      local.set $13
      br $for-loop|1
     end
    end
    local.get $12
    i32.const 1
    i32.add
    local.set $12
    br $for-loop|0
   end
  end
 )
 (func $wasm/kokoro_simd/bilstmF32Simd (param $0 i32) (param $1 i32) (param $2 i32) (param $3 i32) (param $4 i32) (param $5 i32) (param $6 i32) (param $7 i32) (param $8 i32) (param $9 i32) (param $10 i32) (param $11 i32)
  (local $12 v128)
  (local $13 i32)
  (local $14 i32)
  (local $15 f32)
  (local $16 f32)
  (local $17 i32)
  (local $18 i32)
  (local $19 i32)
  (local $20 i32)
  (local $21 i32)
  (local $22 i32)
  (local $23 i32)
  (local $24 i32)
  (local $25 i32)
  (local $26 i32)
  (local $27 i32)
  (local $28 i32)
  (local $29 i32)
  (local $30 i32)
  (local $31 i32)
  local.get $11
  i32.const 2
  i32.shl
  local.tee $18
  local.get $8
  i32.add
  local.set $19
  local.get $18
  local.get $19
  i32.add
  local.tee $20
  local.get $18
  i32.add
  local.set $17
  local.get $10
  i32.const 2
  i32.shl
  local.set $21
  local.get $11
  i32.const 3
  i32.shl
  local.set $24
  loop $for-loop|0
   local.get $11
   local.get $13
   i32.gt_s
   if
    local.get $13
    i32.const 2
    i32.shl
    local.tee $14
    local.get $8
    i32.add
    f32.const 0
    f32.store
    local.get $14
    local.get $19
    i32.add
    f32.const 0
    f32.store
    local.get $13
    i32.const 1
    i32.add
    local.set $13
    br $for-loop|0
   end
  end
  loop $for-loop|1
   local.get $9
   local.get $22
   i32.gt_s
   if
    local.get $0
    local.get $21
    local.get $22
    i32.mul
    i32.add
    local.set $27
    local.get $11
    i32.const 2
    i32.shl
    local.set $28
    i32.const 0
    local.set $13
    loop $for-loop|2
     local.get $13
     local.get $28
     i32.lt_s
     if
      local.get $13
      i32.const 2
      i32.shl
      local.tee $25
      local.get $17
      i32.add
      local.get $1
      local.get $13
      local.get $21
      i32.mul
      i32.add
      local.set $29
      i32.const 0
      local.set $14
      v128.const i32x4 0x00000000 0x00000000 0x00000000 0x00000000
      local.set $12
      local.get $10
      i32.const 3
      i32.sub
      local.set $30
      loop $while-continue|0
       local.get $14
       local.get $30
       i32.lt_s
       if
        local.get $12
        local.get $14
        i32.const 2
        i32.shl
        local.tee $31
        local.get $27
        i32.add
        v128.load
        local.get $29
        local.get $31
        i32.add
        v128.load
        f32x4.mul
        f32x4.add
        local.set $12
        local.get $14
        i32.const 4
        i32.add
        local.set $14
        br $while-continue|0
       end
      end
      local.get $12
      f32x4.extract_lane 0
      local.get $12
      f32x4.extract_lane 1
      f32.add
      local.get $12
      f32x4.extract_lane 2
      f32.add
      local.get $12
      f32x4.extract_lane 3
      f32.add
      local.set $16
      loop $while-continue|1
       local.get $10
       local.get $14
       i32.gt_s
       if
        local.get $16
        local.get $14
        i32.const 2
        i32.shl
        local.tee $30
        local.get $27
        i32.add
        f32.load
        local.get $29
        local.get $30
        i32.add
        f32.load
        f32.mul
        f32.add
        local.set $16
        local.get $14
        i32.const 1
        i32.add
        local.set $14
        br $while-continue|1
       end
      end
      local.get $2
      local.get $13
      local.get $18
      i32.mul
      i32.add
      local.set $29
      i32.const 0
      local.set $14
      v128.const i32x4 0x00000000 0x00000000 0x00000000 0x00000000
      local.set $12
      local.get $11
      i32.const 3
      i32.sub
      local.set $30
      loop $while-continue|00
       local.get $14
       local.get $30
       i32.lt_s
       if
        local.get $12
        local.get $14
        i32.const 2
        i32.shl
        local.tee $31
        local.get $8
        i32.add
        v128.load
        local.get $29
        local.get $31
        i32.add
        v128.load
        f32x4.mul
        f32x4.add
        local.set $12
        local.get $14
        i32.const 4
        i32.add
        local.set $14
        br $while-continue|00
       end
      end
      local.get $12
      f32x4.extract_lane 0
      local.get $12
      f32x4.extract_lane 1
      f32.add
      local.get $12
      f32x4.extract_lane 2
      f32.add
      local.get $12
      f32x4.extract_lane 3
      f32.add
      local.set $15
      loop $while-continue|11
       local.get $11
       local.get $14
       i32.gt_s
       if
        local.get $15
        local.get $14
        i32.const 2
        i32.shl
        local.tee $30
        local.get $8
        i32.add
        f32.load
        local.get $29
        local.get $30
        i32.add
        f32.load
        f32.mul
        f32.add
        local.set $15
        local.get $14
        i32.const 1
        i32.add
        local.set $14
        br $while-continue|11
       end
      end
      local.get $16
      local.get $15
      f32.add
      local.get $3
      local.get $25
      i32.add
      f32.load
      f32.add
      f32.store
      local.get $13
      i32.const 1
      i32.add
      local.set $13
      br $for-loop|2
     end
    end
    local.get $7
    local.get $22
    local.get $24
    i32.mul
    i32.add
    local.set $14
    i32.const 0
    local.set $13
    loop $for-loop|3
     local.get $11
     local.get $13
     i32.gt_s
     if
      f32.const 1
      local.get $17
      local.get $11
      i32.const 3
      i32.mul
      local.get $13
      i32.add
      i32.const 2
      i32.shl
      i32.add
      f32.load
      f32.neg
      call $~lib/math/NativeMathf.exp
      f32.const 1
      f32.add
      f32.div
      f32.const 1
      local.get $17
      local.get $11
      local.get $13
      i32.add
      i32.const 2
      i32.shl
      i32.add
      f32.load
      f32.neg
      call $~lib/math/NativeMathf.exp
      f32.const 1
      f32.add
      f32.div
      local.get $13
      i32.const 2
      i32.shl
      local.tee $25
      local.get $19
      i32.add
      local.tee $26
      f32.load
      f32.mul
      f32.const 1
      local.get $17
      local.get $25
      i32.add
      f32.load
      f32.neg
      call $~lib/math/NativeMathf.exp
      f32.const 1
      f32.add
      f32.div
      local.get $17
      local.get $11
      i32.const 1
      i32.shl
      local.get $13
      i32.add
      i32.const 2
      i32.shl
      i32.add
      f32.load
      call $~lib/math/NativeMathf.tanh
      f32.mul
      f32.add
      local.tee $15
      call $~lib/math/NativeMathf.tanh
      f32.mul
      local.set $16
      local.get $26
      local.get $15
      f32.store
      local.get $20
      local.get $25
      i32.add
      local.get $16
      f32.store
      local.get $14
      local.get $25
      i32.add
      local.get $16
      f32.store
      local.get $13
      i32.const 1
      i32.add
      local.set $13
      br $for-loop|3
     end
    end
    local.get $8
    local.get $20
    local.get $18
    memory.copy
    local.get $22
    i32.const 1
    i32.add
    local.set $22
    br $for-loop|1
   end
  end
  loop $for-loop|4
   local.get $11
   local.get $23
   i32.gt_s
   if
    local.get $23
    i32.const 2
    i32.shl
    local.tee $1
    local.get $8
    i32.add
    f32.const 0
    f32.store
    local.get $1
    local.get $19
    i32.add
    f32.const 0
    f32.store
    local.get $23
    i32.const 1
    i32.add
    local.set $23
    br $for-loop|4
   end
  end
  local.get $9
  i32.const 1
  i32.sub
  local.set $2
  loop $for-loop|5
   local.get $2
   i32.const 0
   i32.ge_s
   if
    local.get $0
    local.get $2
    local.get $21
    i32.mul
    i32.add
    local.set $9
    local.get $11
    i32.const 2
    i32.shl
    local.set $13
    i32.const 0
    local.set $1
    loop $for-loop|6
     local.get $1
     local.get $13
     i32.lt_s
     if
      local.get $1
      i32.const 2
      i32.shl
      local.tee $14
      local.get $17
      i32.add
      local.get $4
      local.get $1
      local.get $21
      i32.mul
      i32.add
      local.set $23
      i32.const 0
      local.set $3
      v128.const i32x4 0x00000000 0x00000000 0x00000000 0x00000000
      local.set $12
      local.get $10
      i32.const 3
      i32.sub
      local.set $25
      loop $while-continue|02
       local.get $3
       local.get $25
       i32.lt_s
       if
        local.get $12
        local.get $3
        i32.const 2
        i32.shl
        local.tee $26
        local.get $9
        i32.add
        v128.load
        local.get $23
        local.get $26
        i32.add
        v128.load
        f32x4.mul
        f32x4.add
        local.set $12
        local.get $3
        i32.const 4
        i32.add
        local.set $3
        br $while-continue|02
       end
      end
      local.get $12
      f32x4.extract_lane 0
      local.get $12
      f32x4.extract_lane 1
      f32.add
      local.get $12
      f32x4.extract_lane 2
      f32.add
      local.get $12
      f32x4.extract_lane 3
      f32.add
      local.set $16
      loop $while-continue|13
       local.get $3
       local.get $10
       i32.lt_s
       if
        local.get $16
        local.get $3
        i32.const 2
        i32.shl
        local.tee $25
        local.get $9
        i32.add
        f32.load
        local.get $23
        local.get $25
        i32.add
        f32.load
        f32.mul
        f32.add
        local.set $16
        local.get $3
        i32.const 1
        i32.add
        local.set $3
        br $while-continue|13
       end
      end
      local.get $5
      local.get $1
      local.get $18
      i32.mul
      i32.add
      local.set $23
      i32.const 0
      local.set $3
      v128.const i32x4 0x00000000 0x00000000 0x00000000 0x00000000
      local.set $12
      local.get $11
      i32.const 3
      i32.sub
      local.set $25
      loop $while-continue|04
       local.get $3
       local.get $25
       i32.lt_s
       if
        local.get $12
        local.get $3
        i32.const 2
        i32.shl
        local.tee $26
        local.get $8
        i32.add
        v128.load
        local.get $23
        local.get $26
        i32.add
        v128.load
        f32x4.mul
        f32x4.add
        local.set $12
        local.get $3
        i32.const 4
        i32.add
        local.set $3
        br $while-continue|04
       end
      end
      local.get $12
      f32x4.extract_lane 0
      local.get $12
      f32x4.extract_lane 1
      f32.add
      local.get $12
      f32x4.extract_lane 2
      f32.add
      local.get $12
      f32x4.extract_lane 3
      f32.add
      local.set $15
      loop $while-continue|15
       local.get $3
       local.get $11
       i32.lt_s
       if
        local.get $15
        local.get $3
        i32.const 2
        i32.shl
        local.tee $25
        local.get $8
        i32.add
        f32.load
        local.get $23
        local.get $25
        i32.add
        f32.load
        f32.mul
        f32.add
        local.set $15
        local.get $3
        i32.const 1
        i32.add
        local.set $3
        br $while-continue|15
       end
      end
      local.get $16
      local.get $15
      f32.add
      local.get $6
      local.get $14
      i32.add
      f32.load
      f32.add
      f32.store
      local.get $1
      i32.const 1
      i32.add
      local.set $1
      br $for-loop|6
     end
    end
    local.get $7
    local.get $2
    local.get $24
    i32.mul
    i32.add
    local.get $18
    i32.add
    local.set $3
    i32.const 0
    local.set $1
    loop $for-loop|7
     local.get $1
     local.get $11
     i32.lt_s
     if
      f32.const 1
      local.get $17
      local.get $11
      i32.const 3
      i32.mul
      local.get $1
      i32.add
      i32.const 2
      i32.shl
      i32.add
      f32.load
      f32.neg
      call $~lib/math/NativeMathf.exp
      f32.const 1
      f32.add
      f32.div
      f32.const 1
      local.get $17
      local.get $1
      local.get $11
      i32.add
      i32.const 2
      i32.shl
      i32.add
      f32.load
      f32.neg
      call $~lib/math/NativeMathf.exp
      f32.const 1
      f32.add
      f32.div
      local.get $1
      i32.const 2
      i32.shl
      local.tee $9
      local.get $19
      i32.add
      local.tee $13
      f32.load
      f32.mul
      f32.const 1
      local.get $9
      local.get $17
      i32.add
      f32.load
      f32.neg
      call $~lib/math/NativeMathf.exp
      f32.const 1
      f32.add
      f32.div
      local.get $17
      local.get $11
      i32.const 1
      i32.shl
      local.get $1
      i32.add
      i32.const 2
      i32.shl
      i32.add
      f32.load
      call $~lib/math/NativeMathf.tanh
      f32.mul
      f32.add
      local.tee $15
      call $~lib/math/NativeMathf.tanh
      f32.mul
      local.set $16
      local.get $13
      local.get $15
      f32.store
      local.get $9
      local.get $20
      i32.add
      local.get $16
      f32.store
      local.get $3
      local.get $9
      i32.add
      local.get $16
      f32.store
      local.get $1
      i32.const 1
      i32.add
      local.set $1
      br $for-loop|7
     end
    end
    local.get $8
    local.get $20
    local.get $18
    memory.copy
    local.get $2
    i32.const 1
    i32.sub
    local.set $2
    br $for-loop|5
   end
  end
 )
 (func $wasm/kokoro_simd/adainSnake1dFP32 (param $0 i32) (param $1 i32) (param $2 i32) (param $3 i32) (param $4 i32) (param $5 i32) (param $6 i32)
  (local $7 i32)
  (local $8 f32)
  (local $9 i32)
  (local $10 i32)
  (local $11 f32)
  (local $12 i32)
  (local $13 f32)
  (local $14 f32)
  (local $15 f32)
  (local $16 i32)
  (local $17 f32)
  (local $18 f32)
  (local $19 f32)
  loop $for-loop|0
   local.get $5
   local.get $9
   i32.gt_s
   if
    local.get $6
    local.get $9
    i32.mul
    i32.const 2
    i32.shl
    local.tee $7
    local.get $0
    i32.add
    local.set $10
    local.get $4
    local.get $7
    i32.add
    local.set $12
    f32.const 0
    local.set $8
    i32.const 0
    local.set $7
    loop $for-loop|1
     local.get $6
     local.get $7
     i32.gt_s
     if
      local.get $8
      local.get $10
      local.get $7
      i32.const 2
      i32.shl
      i32.add
      f32.load
      f32.add
      local.set $8
      local.get $7
      i32.const 1
      i32.add
      local.set $7
      br $for-loop|1
     end
    end
    local.get $8
    local.get $6
    f32.convert_i32_s
    f32.div
    local.set $11
    f32.const 0
    local.set $8
    i32.const 0
    local.set $7
    loop $for-loop|2
     local.get $6
     local.get $7
     i32.gt_s
     if
      local.get $8
      local.get $10
      local.get $7
      i32.const 2
      i32.shl
      i32.add
      f32.load
      local.get $11
      f32.sub
      local.tee $8
      local.get $8
      f32.mul
      f32.add
      local.set $8
      local.get $7
      i32.const 1
      i32.add
      local.set $7
      br $for-loop|2
     end
    end
    f32.const 1
    local.get $8
    local.get $6
    f32.convert_i32_s
    f32.div
    f32.const 9.999999747378752e-06
    f32.add
    f32.sqrt
    f32.div
    local.set $8
    local.get $9
    i32.const 2
    i32.shl
    local.tee $7
    local.get $1
    i32.add
    f32.load
    local.set $13
    local.get $2
    local.get $7
    i32.add
    f32.load
    local.set $14
    f32.const 1
    local.get $3
    local.get $7
    i32.add
    f32.load
    local.tee $17
    f32.div
    f32.const 1
    local.get $17
    f32.abs
    f32.const 9.999999974752427e-07
    f32.gt
    select
    local.set $15
    i32.const 0
    local.set $7
    loop $for-loop|3
     local.get $6
     local.get $7
     i32.gt_s
     if
      local.get $17
      local.get $13
      f32.const 1
      f32.add
      local.get $7
      i32.const 2
      i32.shl
      local.tee $16
      local.get $10
      i32.add
      f32.load
      local.get $11
      f32.sub
      local.get $8
      f32.mul
      f32.mul
      local.get $14
      f32.add
      local.tee $18
      f32.mul
      call $~lib/math/NativeMathf.sin
      local.set $19
      local.get $12
      local.get $16
      i32.add
      local.get $18
      local.get $15
      local.get $19
      f32.mul
      local.get $19
      f32.mul
      f32.add
      f32.store
      local.get $7
      i32.const 1
      i32.add
      local.set $7
      br $for-loop|3
     end
    end
    local.get $9
    i32.const 1
    i32.add
    local.set $9
    br $for-loop|0
   end
  end
 )
)
