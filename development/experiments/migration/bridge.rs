// The probe links the previous experiment's renderer, allowing spare output capacity.
#[unsafe(no_mangle)]
unsafe extern "C" fn render(input: *const u8, len: usize, dst: *mut u8, capacity: usize) -> usize {
    std::panic::catch_unwind(|| {
        // The synchronous Node callback keeps both buffers alive. The source borrow ends before copying.
        let bytes = unsafe { std::slice::from_raw_parts(input, len) };
        let word = |i: usize| u32::from_le_bytes(bytes[i*4..i*4+4].try_into().unwrap()) as usize;
        if word(5) != capacity || word(6) > len || word(7) > len {
            return 0;
        }
        let mut replay = Replay::new(bytes);
        let result = replay.run();
        // The renderer owns a separate Vec and bounds its output by the checked destination size.
        unsafe { std::ptr::copy_nonoverlapping(result.as_ptr(), dst, result.len()) };
        result.len()
    }).unwrap_or(0)
}
