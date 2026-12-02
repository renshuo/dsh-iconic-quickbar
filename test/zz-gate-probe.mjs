// 门禁自检：故意失败，验证 CI 能否拦住坏提交
console.log('this test MUST fail');
process.exit(1);
