# Mesh test fixtures

`square.e`: a 2×2 QUAD4 mesh (9 nodes, 4 elements), Exodus II.

- Source: [MOOSE](https://github.com/idaholab/moose), `examples/ex01_inputfile/square.e`, unchanged since commit `0895867035ea3420a4a8904afdb348aecd4d09ad`.
- License: GNU LGPL 2.1, as part of MOOSE. It is used here unmodified, as test data only. It is not part of the shipped backend.
- Why it's here: VTK's `vtkExodusIIWriter` crashes when asked to write a mesh, so a test can't generate a valid Exodus file at run time.
- Test-data exemption: the file is not made-up data. Its Exodus title record, which Cubit wrote, holds the path it was built under in 2012, `cubit(mcj/projects/trunk/moose_examples/ex01_inputfile/square.e)`. That path names a MOOSE developer's account. The file is kept byte-for-byte so it matches the upstream MOOSE copy, which has been public in idaholab/moose since 2012, so including it here exposes nothing new. Don't add other third-party or real-world files under this exemption.
